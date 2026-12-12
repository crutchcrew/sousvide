//! The media proxy's quota, ported from `features/player/server/proxy-quota.ts` and
//! `proxyStreamSlot` in `features/player/server/proxy.ts`.
//!
//! - **Stream slots.** A subject (a user, or a signed-out client's key) holds at most
//!   [`MAX_STREAMS`] `videoplayback` responses open at once. A [`StreamSlot`] gives its slot back
//!   when dropped.
//! - **Daily bytes.** Relayed bytes count against the subject's budget for the UTC day
//!   (`SOUSVIDE_PROXY_DAILY_BYTES`, 50 GiB by default). The budget is checked when a request starts;
//!   streams already open can push a subject past it, by at most `MAX_STREAMS` responses.

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, Mutex, PoisonError};

use super::log::LimitLog;
use super::refusal::Refusal;
use super::shard_of;

/// Concurrent `videoplayback` streams one subject may hold open.
pub const MAX_STREAMS: u32 = 6;

/// `SOUSVIDE_PROXY_DAILY_BYTES` when unset: 50 GiB.
pub const DEFAULT_DAILY_BYTES: u64 = 53_687_091_200;

const DAY_MS: u64 = 86_400_000;

const SHARDS: usize = 16;

/// Parses `SOUSVIDE_PROXY_DAILY_BYTES`: a positive integer, unset meaning [`DEFAULT_DAILY_BYTES`].
/// `None` for an invalid value, which the app refuses in production and ignores otherwise.
#[must_use]
pub fn parse_daily_bytes(value: Option<&str>) -> Option<u64> {
	let Some(text) = value.filter(|text| !text.is_empty()) else {
		return Some(DEFAULT_DAILY_BYTES);
	};

	// arktype's `string.integer.parse`: an optional minus sign and digits without leading zeros.
	let digits = text.strip_prefix('-').unwrap_or(text);
	let well_formed = !digits.is_empty()
		&& digits.bytes().all(|byte| byte.is_ascii_digit())
		&& (digits == "0" || !digits.starts_with('0'));

	if !well_formed || text.starts_with('-') {
		return None;
	}

	// Past 2^53 the app's number would lose precision, and arktype refuses it as unsafe.
	text.parse::<u64>()
		.ok()
		.filter(|bytes| *bytes > 0 && *bytes <= 9_007_199_254_740_991)
}

#[derive(Debug, Default)]
struct SlotShard {
	open: HashMap<String, u32>,
}

/// The stream slots of every subject.
#[derive(Debug)]
pub struct StreamSlots {
	shards: Arc<[Mutex<SlotShard>]>,
}

impl Default for StreamSlots {
	fn default() -> Self {
		Self {
			shards: (0..SHARDS)
				.map(|_| Mutex::new(SlotShard::default()))
				.collect(),
		}
	}
}

impl StreamSlots {
	#[must_use]
	pub fn new() -> Self {
		Self::default()
	}

	/// `acquireStream`: one of `subject`'s slots, or `None` when all are in use.
	#[must_use]
	pub fn acquire(&self, subject: &str) -> Option<StreamSlot> {
		let index = shard_of(subject, self.shards.len());
		let mut shard = self.shards[index]
			.lock()
			.unwrap_or_else(PoisonError::into_inner);
		let count = shard.open.entry(subject.to_owned()).or_insert(0);

		if *count >= MAX_STREAMS {
			return None;
		}

		*count += 1;

		Some(StreamSlot {
			shards: Arc::clone(&self.shards),
			index,
			subject: subject.to_owned(),
		})
	}

	/// How many slots `subject` holds.
	#[must_use]
	pub fn open(&self, subject: &str) -> u32 {
		let index = shard_of(subject, self.shards.len());
		let shard = self.shards[index]
			.lock()
			.unwrap_or_else(PoisonError::into_inner);

		shard.open.get(subject).copied().unwrap_or(0)
	}
}

/// A held stream slot, given back when dropped.
pub struct StreamSlot {
	shards: Arc<[Mutex<SlotShard>]>,
	index: usize,
	subject: String,
}

impl fmt::Debug for StreamSlot {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		f.debug_struct("StreamSlot")
			.field("subject", &self.subject)
			.finish_non_exhaustive()
	}
}

impl Drop for StreamSlot {
	fn drop(&mut self) {
		let mut shard = self.shards[self.index]
			.lock()
			.unwrap_or_else(PoisonError::into_inner);

		if let Some(count) = shard.open.get_mut(&self.subject) {
			*count -= 1;

			if *count == 0 {
				shard.open.remove(&self.subject);
			}
		}
	}
}

#[derive(Debug, Default, Clone, Copy)]
struct Usage {
	bytes: u64,
	/// The highest threshold (80 or 100 percent) already logged today.
	warned: u8,
}

#[derive(Debug)]
struct ByteShard {
	day: u64,
	usage: HashMap<String, Usage>,
}

impl ByteShard {
	/// Today's table; a new UTC day starts it empty, which also keeps it from growing forever.
	fn today(&mut self, now_ms: u64) -> &mut HashMap<String, Usage> {
		let current = now_ms / DAY_MS;

		if current != self.day {
			self.day = current;
			self.usage.clear();
		}

		&mut self.usage
	}
}

/// The once-per-threshold warning [`DailyBytes::count`] reports.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuotaWarning {
	pub subject: String,
	/// 80 or 100.
	pub percent: u8,
	pub limit: u64,
}

impl fmt::Display for QuotaWarning {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		write!(
			f,
			"[proxy] {} reached {}% of its daily byte budget ({} bytes)",
			self.subject, self.percent, self.limit
		)
	}
}

/// Relayed bytes per subject for the current UTC day.
#[derive(Debug)]
pub struct DailyBytes {
	shards: Box<[Mutex<ByteShard>]>,
}

impl DailyBytes {
	/// The table, starting on the UTC day of `now_ms`.
	#[must_use]
	pub fn new(now_ms: u64) -> Self {
		let shards = (0..SHARDS)
			.map(|_| {
				Mutex::new(ByteShard {
					day: now_ms / DAY_MS,
					usage: HashMap::new(),
				})
			})
			.collect();

		Self { shards }
	}

	fn shard(&self, subject: &str) -> std::sync::MutexGuard<'_, ByteShard> {
		self.shards[shard_of(subject, self.shards.len())]
			.lock()
			.unwrap_or_else(PoisonError::into_inner)
	}

	/// `budgetRetryAfter`: seconds until UTC midnight when `subject` has used `limit` bytes today.
	#[must_use]
	pub fn retry_after(&self, subject: &str, limit: u64, now_ms: u64) -> Option<u64> {
		let mut shard = self.shard(subject);
		let used = shard
			.today(now_ms)
			.get(subject)
			.map_or(0, |usage| usage.bytes);

		if used < limit {
			return None;
		}

		Some(((shard.day + 1) * DAY_MS - now_ms).div_ceil(1000))
	}

	/// `countBytes`: adds relayed bytes to `subject`'s day. Returns the warning to log when the total
	/// first reaches 80 % or 100 % of `limit` today.
	#[must_use = "the warning is the caller's to log"]
	pub fn count(
		&self,
		subject: &str,
		bytes: u64,
		limit: u64,
		now_ms: u64,
	) -> Option<QuotaWarning> {
		let mut shard = self.shard(subject);
		let entry = shard.today(now_ms).entry(subject.to_owned()).or_default();
		entry.bytes += bytes;

		#[expect(
			clippy::cast_precision_loss,
			reason = "byte totals stay far below 2^53, as the app's numbers do"
		)]
		let threshold = if entry.bytes >= limit {
			100
		} else if entry.bytes as f64 >= limit as f64 * 0.8 {
			80
		} else {
			0
		};

		if threshold <= entry.warned {
			return None;
		}

		entry.warned = threshold;

		Some(QuotaWarning {
			subject: subject.to_owned(),
			percent: threshold,
			limit,
		})
	}
}

/// The quota state of one process: stream slots and today's bytes.
#[derive(Debug)]
pub struct ProxyQuota {
	pub slots: StreamSlots,
	pub bytes: DailyBytes,
	/// `SOUSVIDE_PROXY_DAILY_BYTES`.
	pub daily_limit: u64,
}

impl ProxyQuota {
	#[must_use]
	pub fn new(daily_limit: u64, now_ms: u64) -> Self {
		Self {
			slots: StreamSlots::new(),
			bytes: DailyBytes::new(now_ms),
			daily_limit,
		}
	}

	/// `proxyStreamSlot`: the 429 when `subject` has used today's bytes (`Retry-After` until UTC
	/// midnight) or, for a media request, holds every stream slot (`Retry-After: 1`). Otherwise the
	/// slot of a media request, which the response body must hold until it ends, or `None` for
	/// anything else (manifests, captions).
	pub fn stream_slot(
		&self,
		subject: &str,
		media: bool,
		log: &LimitLog,
		now_ms: u64,
	) -> Result<Option<StreamSlot>, Refusal> {
		if let Some(reset_in) = self.bytes.retry_after(subject, self.daily_limit, now_ms) {
			log.record("proxy-daily-bytes", subject, reset_in, now_ms);

			return Err(Refusal::too_many_requests(reset_in));
		}

		if !media {
			return Ok(None);
		}

		if let Some(slot) = self.slots.acquire(subject) {
			return Ok(Some(slot));
		}

		log.record("proxy-streams", subject, 1, now_ms);

		Err(Refusal::too_many_requests(1))
	}
}
