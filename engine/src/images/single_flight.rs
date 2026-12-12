//! One run of a piece of work per key, shared by every concurrent caller (`createImageResolver`'s
//! `inFlight` map).
//!
//! The work runs as its own task, so a client that disconnects doesn't cancel a transform that
//! other callers wait for, and a finished transform still reaches the cache, as the app's promise
//! does. The key is released when the work finishes (or panics), so the next caller starts afresh.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex, PoisonError};

use tokio::sync::watch;

type Flights<T> = Arc<Mutex<HashMap<String, watch::Receiver<Option<T>>>>>;

/// The in-flight work, by key.
#[derive(Debug)]
pub struct SingleFlight<T> {
	flights: Flights<T>,
}

impl<T> Default for SingleFlight<T> {
	fn default() -> Self {
		Self {
			flights: Arc::new(Mutex::new(HashMap::new())),
		}
	}
}

/// Releases a key when the task that holds it ends, however it ends.
struct Release<T> {
	flights: Flights<T>,
	key: String,
}

impl<T> Drop for Release<T> {
	fn drop(&mut self) {
		self.flights
			.lock()
			.unwrap_or_else(PoisonError::into_inner)
			.remove(&self.key);
	}
}

impl<T: Clone + Send + Sync + 'static> SingleFlight<T> {
	#[must_use]
	pub fn new() -> Self {
		Self::default()
	}

	/// The result of `work` for `key`, run once for all callers that ask while it runs. `None` only
	/// when the work panicked.
	pub async fn run<F>(&self, key: &str, work: impl FnOnce() -> F) -> Option<T>
	where
		F: Future<Output = T> + Send + 'static,
	{
		let mut receiver = {
			let mut flights = self.flights.lock().unwrap_or_else(PoisonError::into_inner);

			if let Some(receiver) = flights.get(key) {
				receiver.clone()
			} else {
				let (sender, receiver) = watch::channel(None);
				flights.insert(key.to_owned(), receiver.clone());

				let release = Release {
					flights: Arc::clone(&self.flights),
					key: key.to_owned(),
				};
				let future = work();

				tokio::spawn(async move {
					let release = release;
					let output = future.await;
					let _ = sender.send(Some(output));
					drop(release);
				});

				receiver
			}
		};

		receiver
			.wait_for(Option::is_some)
			.await
			.ok()
			.and_then(|output| output.clone())
	}

	/// How many keys are in flight.
	#[must_use]
	pub fn in_flight(&self) -> usize {
		self.flights
			.lock()
			.unwrap_or_else(PoisonError::into_inner)
			.len()
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::sync::atomic::{AtomicUsize, Ordering};
	use std::time::Duration;

	#[tokio::test]
	async fn concurrent_callers_share_one_run() {
		let flights = Arc::new(SingleFlight::<usize>::new());
		let runs = Arc::new(AtomicUsize::new(0));
		let mut callers = Vec::new();

		for _ in 0..8 {
			let flights = Arc::clone(&flights);
			let runs = Arc::clone(&runs);

			callers.push(tokio::spawn(async move {
				flights
					.run("key", move || async move {
						tokio::time::sleep(Duration::from_millis(50)).await;
						runs.fetch_add(1, Ordering::SeqCst) + 1
					})
					.await
			}));
		}

		for caller in callers {
			assert_eq!(caller.await.ok().flatten(), Some(1));
		}

		assert_eq!(runs.load(Ordering::SeqCst), 1);
		assert_eq!(flights.in_flight(), 0);

		// A later call runs again.
		let again = flights.run("key", || async { 7 }).await;
		assert_eq!(again, Some(7));
	}

	#[tokio::test]
	async fn the_work_finishes_when_its_caller_goes_away() {
		let flights = Arc::new(SingleFlight::<usize>::new());
		let done = Arc::new(AtomicUsize::new(0));
		let finished = Arc::clone(&done);

		let caller = {
			let flights = Arc::clone(&flights);
			tokio::spawn(async move {
				flights
					.run("key", move || async move {
						tokio::time::sleep(Duration::from_millis(30)).await;
						finished.fetch_add(1, Ordering::SeqCst);
						1
					})
					.await
			})
		};

		tokio::time::sleep(Duration::from_millis(5)).await;
		caller.abort();
		tokio::time::sleep(Duration::from_millis(60)).await;

		assert_eq!(done.load(Ordering::SeqCst), 1);
		assert_eq!(flights.in_flight(), 0);
	}

	fn boom() -> usize {
		panic!("boom")
	}

	#[tokio::test]
	async fn a_panic_releases_the_key() {
		let flights = SingleFlight::<usize>::new();
		let failed = flights.run("key", || async { boom() }).await;

		assert_eq!(failed, None);
		assert_eq!(flights.in_flight(), 0);
		assert_eq!(flights.run("key", || async { 2 }).await, Some(2));
	}
}
