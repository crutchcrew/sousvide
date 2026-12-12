//! The token-bucket limiter, ported from `createRateLimiter` in `server/limits.ts`.
//!
//! A bucket holds `capacity` tokens and gains `refill_per_sec` a second; a request takes one or is
//! told how many seconds until one is there. Idle buckets (full again, so holding nothing a fresh
//! bucket wouldn't) are swept lazily, at most once a minute. The map is capped at `max_buckets`,
//! and each group (a user, or a client's /48) at `max_buckets_per_group`, but a bucket that is
//! still limiting is never evicted: when a cap is reached with only active buckets, a new key is
//! refused for five seconds (fails closed).
//!
//! The arithmetic is the app's, in `f64` and in the same order, so both sides agree to the last
//! token. The map is sharded by group: a group always lives in one shard, so the per-group cap is
//! exact, and the global cap is a shared counter. With one shard ([`RateLimiter::with_caps`] and
//! `shards = 1`) the limiter replays the app's sequence of decisions exactly; with more, only the
//! moment idle buckets are swept differs, which can change a decision only while a cap is full.

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};

use super::shard_of;

/// A token bucket's shape.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rule {
	pub capacity: f64,
	pub refill_per_sec: f64,
}

impl Rule {
	#[must_use]
	pub const fn new(capacity: f64, refill_per_sec: f64) -> Self {
		Self {
			capacity,
			refill_per_sec,
		}
	}
}

/// The outcome of one take.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RateResult {
	Allowed,
	/// Seconds until a token is available.
	Limited {
		retry_after: u64,
	},
}

const SWEEP_INTERVAL_MS: f64 = 60_000.0;

/// The default caps of the process-wide limiter.
pub const MAX_BUCKETS: usize = 50_000;

/// The default per-group cap.
pub const MAX_BUCKETS_PER_GROUP: usize = 1000;

const FULL_SWEEP_INTERVAL_MS: f64 = 1000.0;

/// What a new key is told to wait while every slot holds an active bucket.
const FULL_RETRY_AFTER_SEC: u64 = 5;

const DEFAULT_SHARDS: usize = 16;

#[derive(Debug, Clone)]
struct Bucket {
	group: String,
	tokens: f64,
	updated_at: f64,
	full_at: f64,
}

#[derive(Debug)]
struct Shard {
	buckets: HashMap<String, Bucket>,
	group_counts: HashMap<String, usize>,
	last_sweep: f64,
}

impl Shard {
	/// Drops every bucket that is full again; returns how many went.
	fn sweep(&mut self, time: f64) -> usize {
		self.last_sweep = time;
		let before = self.buckets.len();
		let group_counts = &mut self.group_counts;

		self.buckets.retain(|_, bucket| {
			if bucket.full_at > time {
				return true;
			}

			if let Some(count) = group_counts.get_mut(&bucket.group) {
				*count -= 1;

				if *count == 0 {
					group_counts.remove(&bucket.group);
				}
			}

			false
		});

		before - self.buckets.len()
	}
}

/// An in-memory token-bucket limiter.
#[derive(Debug)]
pub struct RateLimiter {
	shards: Box<[Mutex<Shard>]>,
	total: AtomicUsize,
	max_buckets: usize,
	max_buckets_per_group: usize,
}

#[expect(
	clippy::cast_precision_loss,
	reason = "millisecond timestamps stay far below 2^53, as they do in JavaScript"
)]
fn ms(now_ms: u64) -> f64 {
	now_ms as f64
}

impl Default for RateLimiter {
	fn default() -> Self {
		Self::with_caps(MAX_BUCKETS, MAX_BUCKETS_PER_GROUP, DEFAULT_SHARDS, 0)
	}
}

impl RateLimiter {
	/// The process-wide limiter's caps, created at `now_ms` (the first sweep is due a minute later).
	#[must_use]
	pub fn new(now_ms: u64) -> Self {
		Self::with_caps(MAX_BUCKETS, MAX_BUCKETS_PER_GROUP, DEFAULT_SHARDS, now_ms)
	}

	/// A limiter with its own caps and shard count, created at `now_ms`.
	#[must_use]
	pub fn with_caps(
		max_buckets: usize,
		max_buckets_per_group: usize,
		shards: usize,
		now_ms: u64,
	) -> Self {
		let shards = (0..shards.max(1))
			.map(|_| {
				Mutex::new(Shard {
					buckets: HashMap::new(),
					group_counts: HashMap::new(),
					last_sweep: ms(now_ms),
				})
			})
			.collect();

		Self {
			shards,
			total: AtomicUsize::new(0),
			max_buckets,
			max_buckets_per_group,
		}
	}

	/// How many buckets are held right now.
	#[must_use]
	pub fn size(&self) -> usize {
		self.total.load(Ordering::Relaxed)
	}

	fn lock(&self, index: usize) -> std::sync::MutexGuard<'_, Shard> {
		self.shards[index]
			.lock()
			.unwrap_or_else(PoisonError::into_inner)
	}

	fn sweep_shard(&self, shard: &mut Shard, time: f64) {
		let removed = shard.sweep(time);
		self.total.fetch_sub(removed, Ordering::Relaxed);
	}

	/// Takes one token from `key`'s bucket in `group` at `now_ms`.
	///
	/// A key must always come with the same group, as every key the app builds does (it embeds the
	/// subject the group is derived from): buckets live in their group's shard, so with more than one
	/// shard the same key under two groups would be two buckets where the app keeps one.
	pub fn take(&self, key: &str, rule: Rule, group: &str, now_ms: u64) -> RateResult {
		let time = ms(now_ms);
		let index = shard_of(group, self.shards.len());
		let mut shard = self.lock(index);

		if time - shard.last_sweep >= SWEEP_INTERVAL_MS {
			self.sweep_shard(&mut shard, time);
		}

		if !shard.buckets.contains_key(key) {
			let full = |shard: &Shard| {
				self.size() >= self.max_buckets
					|| shard.group_counts.get(group).copied().unwrap_or(0)
						>= self.max_buckets_per_group
			};

			if full(&shard) {
				// A full map under flood would otherwise be swept on every request.
				if time - shard.last_sweep >= FULL_SWEEP_INTERVAL_MS {
					self.sweep_shard(&mut shard, time);

					// The global cap counts every shard, so sweep the others too.
					if self.size() >= self.max_buckets && self.shards.len() > 1 {
						drop(shard);
						self.sweep_others(index, time);
						shard = self.lock(index);
					}
				}

				if full(&shard) {
					return RateResult::Limited {
						retry_after: FULL_RETRY_AFTER_SEC,
					};
				}
			}

			// The shard may have been unlocked to sweep the others, and another request for this key
			// may have created its bucket meanwhile: count a new bucket only once.
			if let std::collections::hash_map::Entry::Vacant(slot) =
				shard.buckets.entry(key.to_owned())
			{
				slot.insert(Bucket {
					group: group.to_owned(),
					tokens: rule.capacity,
					updated_at: time,
					full_at: time,
				});
				*shard.group_counts.entry(group.to_owned()).or_insert(0) += 1;
				self.total.fetch_add(1, Ordering::Relaxed);
			}
		}

		let Some(bucket) = shard.buckets.get_mut(key) else {
			return RateResult::Limited {
				retry_after: FULL_RETRY_AFTER_SEC,
			};
		};

		let elapsed_sec = (time - bucket.updated_at).max(0.0) / 1000.0;
		let tokens = rule
			.capacity
			.min(bucket.tokens + elapsed_sec * rule.refill_per_sec);
		bucket.updated_at = time;

		if tokens < 1.0 {
			bucket.tokens = tokens;
			bucket.full_at = time + ((rule.capacity - tokens) / rule.refill_per_sec) * 1000.0;

			return RateResult::Limited {
				retry_after: seconds_ceil((1.0 - tokens) / rule.refill_per_sec),
			};
		}

		bucket.tokens = tokens - 1.0;
		bucket.full_at = time + ((rule.capacity - bucket.tokens) / rule.refill_per_sec) * 1000.0;

		RateResult::Allowed
	}

	fn sweep_others(&self, except: usize, time: f64) {
		for index in (0..self.shards.len()).filter(|index| *index != except) {
			let mut shard = self.lock(index);

			if time - shard.last_sweep >= FULL_SWEEP_INTERVAL_MS {
				self.sweep_shard(&mut shard, time);
			}
		}
	}

	/// `checkLimits`: takes a token from each `(key, rule, group)` in order and returns the
	/// `Retry-After` of the first empty bucket, or `None` when the request may go ahead. Put the
	/// coarsest rule first, so a refused request never reaches the finer buckets.
	pub fn check(&self, checks: &[(&str, Rule, &str)], now_ms: u64) -> Option<u64> {
		checks.iter().find_map(
			|(key, rule, group)| match self.take(key, *rule, group, now_ms) {
				RateResult::Allowed => None,
				RateResult::Limited { retry_after } => Some(retry_after),
			},
		)
	}
}

/// `Math.ceil` of a positive number of seconds, as the integer the `Retry-After` header carries.
#[expect(
	clippy::cast_possible_truncation,
	clippy::cast_sign_loss,
	reason = "retry-after values are small positive integers once rounded up"
)]
fn seconds_ceil(value: f64) -> u64 {
	value.ceil().max(0.0) as u64
}

/// The app's table of limits (`LIMITS`). The README's table mirrors it.
pub mod rules {
	use super::Rule;

	/// Per user: ten diagnostic batches, then one every six seconds.
	pub const PLAYBACK_DIAGNOSTICS: Rule = Rule::new(10.0, 1.0 / 6.0);
	/// Per IP and username: 5 attempts per minute.
	pub const SIGN_IN_ACCOUNT: Rule = Rule::new(5.0, 5.0 / 60.0);
	/// Per IP: 30 attempts per minute, whatever the username.
	pub const SIGN_IN_IP: Rule = Rule::new(30.0, 30.0 / 60.0);
	/// Per IPv6 /48: 120 attempts per minute.
	pub const SIGN_IN_IP48: Rule = Rule::new(120.0, 120.0 / 60.0);
	/// Per IPv6 /48 and username: 20 attempts per minute.
	pub const SIGN_IN_ACCOUNT48: Rule = Rule::new(20.0, 20.0 / 60.0);
	/// Per IP: a burst of 60 app token refreshes, then 1 per second.
	pub const REFRESH: Rule = Rule::new(60.0, 1.0);
	/// Per IP: 3 registrations per hour.
	pub const REGISTER: Rule = Rule::new(3.0, 3.0 / 3600.0);
	/// Per IP: invitation checks and invite registrations, 5 refilled at 10 per hour.
	pub const INVITATION: Rule = Rule::new(5.0, 10.0 / 3600.0);
	/// Per IPv6 /48: four times the per-address invitation bucket.
	pub const INVITATION48: Rule = Rule::new(20.0, 40.0 / 3600.0);
	/// Every client together: 100 six-letter invitation codes tried per hour.
	pub const INVITATION_SHORT_CODES: Rule = Rule::new(100.0, 100.0 / 3600.0);
	/// Per IP: TV pairing codes, a burst of 10, then 1 per minute.
	pub const PAIRING: Rule = Rule::new(10.0, 1.0 / 60.0);
	/// Per IPv6 /48: four times the per-address pairing bucket.
	pub const PAIRING48: Rule = Rule::new(40.0, 4.0 / 60.0);
	/// Per user and per IP: pairing code lookups and decisions, 10 then 1 per 10 seconds.
	pub const PAIRING_CODE: Rule = Rule::new(10.0, 1.0 / 10.0);
	/// Per user (or IP): a burst of 30 searches, then 1 every 2 seconds.
	pub const SEARCH: Rule = Rule::new(30.0, 0.5);
	/// Per user: watch-progress writes, a burst of 60 then 1 per second.
	pub const PROGRESS: Rule = Rule::new(60.0, 1.0);
	/// Per user: 10 Gravatar imports per hour.
	pub const GRAVATAR_IMPORT: Rule = Rule::new(10.0, 10.0 / 3600.0);
	/// Per user (or IP): player resolves (PO tokens and tickets), a burst of 20 then 1 every 3 s.
	pub const PLAYER: Rule = Rule::new(20.0, 20.0 / 60.0);
	/// Public mode, per signed-out client: 30 page renders that can reach YouTube, then 1 every 2 s.
	pub const ANONYMOUS_PAGES: Rule = Rule::new(30.0, 0.5);
	/// Public mode, all signed-out clients together: 120 page renders, then 2 per second.
	pub const ANONYMOUS_PAGES_GLOBAL: Rule = Rule::new(120.0, 2.0);
	/// Public mode, per signed-out client: 300 `/_image` requests, then 5 per second.
	pub const ANONYMOUS_IMAGES: Rule = Rule::new(300.0, 5.0);
	/// Public mode, all signed-out clients together: 1000 `/_image` requests, then 20 per second.
	pub const ANONYMOUS_IMAGES_GLOBAL: Rule = Rule::new(1000.0, 20.0);
	/// Per user (or IP): requests through the player proxy, a burst of 120 then 4 per second.
	pub const PROXY_REQUESTS: Rule = Rule::new(120.0, 4.0);
	/// Per IP: signed HLS requests from AVPlayer and AirPlay receivers, a burst of 500 then 4 per second.
	pub const AIRPLAY_REQUESTS: Rule = Rule::new(500.0, 4.0);

	/// Every rule under the name the app's `LIMITS` gives it.
	pub const ALL: [(&str, Rule); 23] = [
		("playbackDiagnostics", PLAYBACK_DIAGNOSTICS),
		("signInAccount", SIGN_IN_ACCOUNT),
		("signInIp", SIGN_IN_IP),
		("signInIp48", SIGN_IN_IP48),
		("signInAccount48", SIGN_IN_ACCOUNT48),
		("refresh", REFRESH),
		("register", REGISTER),
		("invitation", INVITATION),
		("invitation48", INVITATION48),
		("invitationShortCodes", INVITATION_SHORT_CODES),
		("pairing", PAIRING),
		("pairing48", PAIRING48),
		("pairingCode", PAIRING_CODE),
		("search", SEARCH),
		("progress", PROGRESS),
		("gravatarImport", GRAVATAR_IMPORT),
		("player", PLAYER),
		("anonymousPages", ANONYMOUS_PAGES),
		("anonymousPagesGlobal", ANONYMOUS_PAGES_GLOBAL),
		("anonymousImages", ANONYMOUS_IMAGES),
		("anonymousImagesGlobal", ANONYMOUS_IMAGES_GLOBAL),
		("proxyRequests", PROXY_REQUESTS),
		("airplayRequests", AIRPLAY_REQUESTS),
	];
}
