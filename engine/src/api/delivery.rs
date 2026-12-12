//! Getting the [`Invalidation`]s an engine write carries to Bun, whatever happens to the request
//! or to the first attempt.
//!
//! Bun answers some checks from memory only: an access token is refused by its in-memory revoked
//! set, an API token by its token cache. An event Bun never hears of leaves a signed-out device
//! signed in until the access token expires, so delivery can't be best effort:
//!
//! - **Chunks under Bun's cap.** `POST /api/engine/invalidate` refuses a body over 64 KiB (413) and
//!   then applies none of it. A password change that signs 800 devices out is 72 KB of events, so
//!   the events go in bodies of at most [`MAX_CHUNK_BYTES`], as many as it takes.
//! - **The first attempt before the response**, as before: read-your-writes for the next request,
//!   whichever process answers it. The pipeline runs it in the request's own task, which a client
//!   that leaves can't cancel (`Api::handle`).
//! - **Retries after it.** A chunk Bun didn't take (unreachable, timed out, a 5xx) is queued, and
//!   one background task resends the queue with a backoff from [`FIRST_BACKOFF`] to
//!   [`MAX_BACKOFF`] until Bun takes it or [`RETRY_WINDOW`] has passed: ten minutes, the life of an
//!   access token, after which a revocation has nothing left to refuse and Bun's five-minute caches
//!   have expired on their own. A Bun that restarted meanwhile reloads revocations from SQLite at
//!   boot; the retry is then harmless, as every kind Bun is sent again is idempotent (a set or a
//!   delete; `engine-calls.spec.ts` applies each twice).
//! - **One refused event can't hold the others back.** Bun applies none of a body with an event it
//!   refuses (a 4xx), so such a chunk is resent one event at a time.
//! - **Nothing is dropped silently.** Every failure is logged as `[engine] cannot tell the web
//!   process to drop its caches: …` and counted in `sousvide_engine_invalidations_undelivered_total`
//!   ([`Undelivered`]); giving up (the window, the queue's cap) is logged as an error line of its own.
//! - **Not retried:** the kinds that ask Bun to act rather than forget (`warm-feeds`,
//!   `cancel-warming`). A late cancel would stop a warm-up the user started after it; they are
//!   logged and counted as abandoned instead.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use http::StatusCode;

use super::Shared;
use super::invalidate::Invalidation;

/// The largest body sent at once: half Bun's `MAX_BODY_BYTES` (64 KiB), so Bun's cap never decides.
pub const MAX_CHUNK_BYTES: usize = 32 * 1024;

/// How long an undelivered event is retried: an access token's lifetime (`ACCESS_TTL_SECONDS`).
pub const RETRY_WINDOW: Duration = Duration::from_secs(600);

/// The wait before the first retry, doubled after each failed round up to [`MAX_BACKOFF`].
pub const FIRST_BACKOFF: Duration = Duration::from_millis(250);
pub const MAX_BACKOFF: Duration = Duration::from_secs(10);

/// Distinct events the retry queue holds at most (a few MB); past it an event is given up, loudly.
const MAX_PENDING: usize = 65_536;

/// What became of events Bun didn't take at once, for the `outcome` label of the metric.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Undelivered {
	/// The first attempt failed; queued for a retry.
	Retrying,
	/// Delivered by a retry.
	Recovered,
	/// Given up: past [`RETRY_WINDOW`], over the queue's cap, or a kind that isn't retried.
	Abandoned,
}

impl Undelivered {
	/// The metric's `outcome` label.
	#[must_use]
	pub fn label(self) -> &'static str {
		match self {
			Self::Retrying => "retrying",
			Self::Recovered => "recovered",
			Self::Abandoned => "abandoned",
		}
	}
}

/// Counts events by what became of them (`sousvide_engine_invalidations_undelivered_total`).
pub type DeliveryObserver = Box<dyn Fn(Undelivered, u32) + Send + Sync>;

/// Why Bun didn't take a body.
pub(crate) enum Failure {
	/// Bun answered, but not 204.
	Refused(StatusCode),
	/// No answer: not listening, the connection failed, or the deadline passed.
	Unreachable(String),
}

impl std::fmt::Display for Failure {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		match self {
			Self::Refused(status) => write!(f, "it answered {status}"),
			Self::Unreachable(error) => f.write_str(error),
		}
	}
}

/// The body of `POST /api/engine/invalidate`, in as many chunks as keep each at most `max_bytes`
/// (an event larger than that on its own goes alone). Order is kept.
#[must_use]
pub fn chunks(events: &[Invalidation], max_bytes: usize) -> Vec<Vec<Invalidation>> {
	// `{"events":[` … `]}`
	const FRAME: usize = 13;

	let mut chunks: Vec<Vec<Invalidation>> = Vec::new();
	let mut current: Vec<Invalidation> = Vec::new();
	let mut size = FRAME;

	for event in events {
		let length = serde_json::to_string(event).map_or(0, |text| text.len());
		let added = length + usize::from(!current.is_empty());

		if !current.is_empty() && size + added > max_bytes {
			chunks.push(std::mem::take(&mut current));
			size = FRAME;
		}

		size += length + usize::from(!current.is_empty());
		current.push(event.clone());
	}

	if !current.is_empty() {
		chunks.push(current);
	}

	chunks
}

/// The retry queue: each event with the instant it is given up at.
pub(crate) struct Deliveries {
	queue: Mutex<Queue>,
	pub(crate) observer: Option<DeliveryObserver>,
}

#[derive(Default)]
struct Queue {
	events: HashMap<Invalidation, Instant>,
	/// Whether the retry task runs.
	worker: bool,
}

impl Deliveries {
	pub(crate) fn new(observer: Option<DeliveryObserver>) -> Self {
		Self {
			queue: Mutex::default(),
			observer,
		}
	}

	fn observe(&self, outcome: Undelivered, count: usize) {
		if count > 0
			&& let Some(observer) = &self.observer
		{
			observer(outcome, u32::try_from(count).unwrap_or(u32::MAX));
		}
	}

	/// Queues `events` until `deadline`; whether the caller must start the retry task.
	fn enqueue(&self, events: Vec<(Invalidation, Instant)>) -> bool {
		let mut queue = self.queue.lock().unwrap_or_else(PoisonError::into_inner);
		let mut over = 0;

		for (event, deadline) in events {
			if let Some(until) = queue.events.get_mut(&event) {
				*until = (*until).max(deadline);
			} else if queue.events.len() < MAX_PENDING {
				queue.events.insert(event, deadline);
			} else {
				over += 1;
			}
		}

		let start = !queue.worker && !queue.events.is_empty();
		queue.worker |= start;
		drop(queue);

		if over > 0 {
			eprintln!(
				"[engine] error: {over} cache invalidations for the web process were dropped: the retry queue is full ({MAX_PENDING})"
			);
			self.observe(Undelivered::Abandoned, over);
		}

		start
	}

	/// Everything queued, or `None` (and the task is to stop) when nothing is.
	fn take(&self) -> Option<Vec<(Invalidation, Instant)>> {
		let mut queue = self.queue.lock().unwrap_or_else(PoisonError::into_inner);

		if queue.events.is_empty() {
			queue.worker = false;
			return None;
		}

		Some(queue.events.drain().collect())
	}
}

impl Shared {
	/// Delivers `events` to Bun: the first attempt now, retries in the background.
	pub(crate) async fn deliver(self: &Arc<Self>, events: Vec<Invalidation>) {
		if events.is_empty() {
			return;
		}

		let failed = self.post_events(events).await;

		if failed.is_empty() {
			return;
		}

		let (retried, dropped): (Vec<_>, Vec<_>) =
			failed.into_iter().partition(Invalidation::retryable);

		if !dropped.is_empty() {
			eprintln!(
				"[engine] error: the web process did not take {} event(s) that are not retried: {}",
				dropped.len(),
				super::invalidate::bun_request(&dropped)
			);
			self.deliveries
				.observe(Undelivered::Abandoned, dropped.len());
		}

		if retried.is_empty() {
			return;
		}

		eprintln!(
			"[engine] {} cache invalidation(s) for the web process are queued for a retry",
			retried.len()
		);
		self.deliveries
			.observe(Undelivered::Retrying, retried.len());

		let deadline = Instant::now() + RETRY_WINDOW;
		let queued = retried.into_iter().map(|event| (event, deadline)).collect();

		if self.deliveries.enqueue(queued) {
			tokio::spawn(Arc::clone(self).retry());
		}
	}

	/// The retry task: resends the queue until it is empty.
	async fn retry(self: Arc<Self>) {
		let mut wait = FIRST_BACKOFF;

		loop {
			tokio::time::sleep(wait).await;

			let Some(queued) = self.deliveries.take() else {
				return;
			};

			let now = Instant::now();
			let (live, expired): (Vec<_>, Vec<_>) =
				queued.into_iter().partition(|(_, until)| *until > now);

			if !expired.is_empty() {
				let events: Vec<Invalidation> =
					expired.into_iter().map(|(event, _)| event).collect();
				eprintln!(
					"[engine] error: gave up telling the web process to drop {} cache entries after {} s: {}",
					events.len(),
					RETRY_WINDOW.as_secs(),
					super::invalidate::bun_request(&events)
				);
				self.deliveries
					.observe(Undelivered::Abandoned, events.len());
			}

			let deadlines: HashMap<Invalidation, Instant> = live.iter().cloned().collect();
			let tried = live.len();
			let failed = self
				.post_events(live.into_iter().map(|(event, _)| event).collect())
				.await;
			let recovered = tried - failed.len();

			if recovered > 0 {
				eprintln!(
					"[engine] the web process took {recovered} cache invalidation(s) on a retry"
				);
				self.deliveries.observe(Undelivered::Recovered, recovered);
			}

			wait = if failed.is_empty() {
				FIRST_BACKOFF
			} else {
				(wait * 2).min(MAX_BACKOFF)
			};

			let requeued = failed
				.into_iter()
				.map(|event| {
					let until = deadlines.get(&event).copied().unwrap_or(now);
					(event, until)
				})
				.collect();
			self.deliveries.enqueue(requeued);
		}
	}

	/// Posts `events` in chunks; the events Bun didn't take.
	async fn post_events(&self, events: Vec<Invalidation>) -> Vec<Invalidation> {
		let mut failed = Vec::new();
		let mut reachable = true;

		for chunk in chunks(&events, MAX_CHUNK_BYTES) {
			// Bun didn't answer the last chunk: it won't answer this one in time either
			if !reachable {
				failed.extend(chunk);
				continue;
			}

			match self.bun.invalidate(&chunk).await {
				Ok(()) => {}
				// Bun applied none of the body: one event it refuses mustn't hold back the rest
				Err(Failure::Refused(status)) if status.is_client_error() && chunk.len() > 1 => {
					for event in chunk {
						if self
							.bun
							.invalidate(std::slice::from_ref(&event))
							.await
							.is_err()
						{
							failed.push(event);
						}
					}
				}
				Err(failure) => {
					reachable = matches!(failure, Failure::Refused(_));
					failed.extend(chunk);
				}
			}
		}

		failed
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::api::invalidate::bun_request;

	fn revoked(count: usize) -> Vec<Invalidation> {
		(0..count)
			.map(|index| Invalidation::SessionRevoked {
				session_id: format!("{index:022}"),
				revoked_at: 1_800_000_000_000,
			})
			.collect()
	}

	#[test]
	fn a_large_revocation_goes_in_bodies_under_the_cap() {
		let events = revoked(800);
		// One body would be over Bun's 64 KiB: the 413 that applied none of it
		assert!(bun_request(&events).len() > 64 * 1024);

		let chunks = chunks(&events, MAX_CHUNK_BYTES);

		assert!(chunks.len() > 1);
		for chunk in &chunks {
			assert!(bun_request(chunk).len() <= MAX_CHUNK_BYTES);
		}
		assert_eq!(chunks.concat(), events);
	}

	#[test]
	fn small_batches_stay_one_body() {
		let events = revoked(3);
		assert_eq!(
			chunks(&events, MAX_CHUNK_BYTES),
			std::slice::from_ref(&events)
		);
		assert_eq!(
			chunks(&[], MAX_CHUNK_BYTES),
			Vec::<Vec<Invalidation>>::new()
		);

		// The cap is exact: a body of exactly `max` bytes is one chunk
		let exact = bun_request(&events).len();
		assert_eq!(chunks(&events, exact).len(), 1);
		assert_eq!(chunks(&events, exact - 1).len(), 2);
	}

	#[test]
	fn an_event_over_the_cap_goes_alone() {
		let big = Invalidation::Cached {
			key: "k".repeat(100),
		};
		let events = vec![big.clone(), big.clone()];
		assert_eq!(chunks(&events, 50), [vec![big.clone()], vec![big]]);
	}

	#[test]
	fn the_queue_keeps_the_later_deadline_and_one_task() {
		let deliveries = Deliveries::new(None);
		let event = revoked(1).remove(0);
		let now = Instant::now();

		assert!(deliveries.enqueue(vec![(event.clone(), now)]));
		// The task runs: a second failure only queues
		assert!(!deliveries.enqueue(vec![(event.clone(), now + RETRY_WINDOW)]));
		assert_eq!(
			deliveries.take(),
			Some(vec![(event.clone(), now + RETRY_WINDOW)])
		);
		// Empty: the task stops, and the next failure starts another
		assert_eq!(deliveries.take(), None);
		assert!(deliveries.enqueue(vec![(event, now)]));
	}
}
