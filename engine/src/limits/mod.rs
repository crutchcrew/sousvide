//! Request limits, ported from `server/limits.ts`, `server/anonymous-budget.ts`,
//! `server/limit-log.ts` and `features/player/server/proxy-quota.ts`.
//!
//! - [`rate`]: the token-bucket limiter, the app's table of rules ([`rate::LIMITS`]) and
//!   [`rate::check_limits`].
//! - [`refusal`]: the 401 and 429 responses those limits answer with, byte for byte.
//! - [`anonymous_budget`]: the public-mode budget of signed-out page and image requests.
//! - [`proxy_quota`]: the daily byte budget and concurrent stream slots of the media proxy.
//! - [`log`]: the throttled `[limit] 429 …` log line.
//!
//! Each process keeps its own buckets in memory, as the app does. Once the engine serves a route,
//! its limits count there and nowhere else.

pub mod anonymous_budget;
pub mod log;
pub mod proxy_quota;
pub mod rate;
pub mod refusal;

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

/// The shard a key belongs to, out of `count`.
pub(crate) fn shard_of(key: &str, count: usize) -> usize {
	let mut hasher = DefaultHasher::new();
	key.hash(&mut hasher);

	usize::try_from(hasher.finish() % u64::try_from(count.max(1)).unwrap_or(1)).unwrap_or(0)
}
