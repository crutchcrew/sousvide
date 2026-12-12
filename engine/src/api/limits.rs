//! Rate limits for the API routes the engine answers, and which process owns each bucket.
//!
//! # The problem
//!
//! Bun's limiter is in memory. A bucket is a key (`user:<id>:progress`, `ip:<client>:search`), and
//! several routes may spend the same one: `progress` is spent by `PATCH /api/watch/<id>`, by
//! `PUT /api/playlists/HL…/videos/<id>` (both `api:library`) and by `POST /api/v1/auth/history/<id>`. If the engine served some of those routes from a bucket of its
//! own while Bun served the rest from another, a client would get each budget twice.
//!
//! # The design: one owner per bucket
//!
//! Every bucket name an API route spends is listed in [`SPENDERS`] with every place that spends it:
//! the `api:<area>` feature of each route, or [`BUN`] for code that stays in Bun (pages, YouTube
//! routes). At boot, a bucket whose spenders are all areas the engine serves is **owned by the
//! engine**: it is counted here, in the engine's [`RateLimiter`] (the port of `createRateLimiter`),
//! and Bun never sees a request that spends it. Every other bucket is **owned by Bun**: the engine
//! asks Bun to spend it (`POST /api/engine/limits` on the loopback, with the per-boot secret), so
//! the one bucket in Bun's memory counts every request whichever process answers it.
//!
//! - **A forward the client chooses.** The engine hands some requests to Bun before the route's
//!   limit, and the client decides which: the legacy `session` cookie, a refresh cookie next to a
//!   missing or refused access cookie, Basic credentials (identity Bun must settle), and a path the
//!   router doesn't match but Astro still routes (`%`-encoded, a trailing slash). Bun's route then
//!   spends Bun's copy of the bucket. If the engine counted the same bucket on its own, a client
//!   could spend its budget in the engine, then add `Cookie: session=x` and spend it again in Bun.
//!   So a bucket whose routes can be reached that way must list [`BUN`]: one count, in Bun, for
//!   requests either process answers. Every route of a user-keyed bucket can be reached so (the
//!   identity forward comes first), so today every row lists [`BUN`].
//! - **Engine-owned buckets** are for routes no request can reach unspent; such a bucket is spent
//!   in the engine for every request the engine answers. None is, today.
//! - **Bun-owned buckets cost a round trip to Bun** per limited request: one line on Bun's limits
//!   socket ([`super::bun_socket`], `packages/app/src/server/engine-socket.ts`), which runs
//!   `checkLimits` without HTTP or Astro in front, or `POST /api/engine/limits` when the socket
//!   isn't there. When Bun can't answer (restarting), the engine forwards the request to Bun
//!   instead, which then answers it with its own route and bucket, or the front door's 503.
//! - **A request spent here, then handed to Bun** (a History write of a stub, which Bun fetches;
//!   a row pruned between the check and the write) carries the keys the engine spent in
//!   [`SPENT_HEADER`]. Bun trusts it only next to the per-boot secret (the front door drops a
//!   client's copy) and skips each key once in its `rateLimit`, so the request counts once.
//! - **A bucket changes owner only at boot**, when `SOUSVIDE_ENGINE_FEATURES` changes. Buckets
//!   live in memory in both processes, so a restart resets them either way.
//! - **Caps.** `MAX_BUCKETS` and the per-group cap apply per process, as they did per process
//!   before. They guard memory, not budgets.
//! - **The anonymous budget** (`anonymous:pages`, `ip:<client>:pages`) belongs to Bun's pages; the
//!   engine forwards the anonymous requests that would spend it (see [`super::gate`]).
//!
//! # For an area
//!
//! A route declares its limit as the TS route does ([`RouteLimit`]: the `LIMITS` rule, the subject,
//! the key name). Add the route's area to the bucket's row in [`SPENDERS`], and the owner follows.
//! The rows for the limits routes declare are already there; a bucket a handler spends itself (the
//! TS calls `checkLimits`: `refresh`, `register`, `invitation`, sign-in) needs a new row, with
//! [`BUN`] wherever a page or a Bun route spends it too.

use std::collections::HashMap;
use std::fmt::Write as _;

use crate::limits::rate::{Rule, rules};
use crate::net::client_addr::{subject_group, subject_key};

/// Marks a spender that stays in Bun.
pub const BUN: &str = "bun";

/// Every bucket name (`limit.key ?? limit.bucket`) an API route spends, with all its spenders.
///
/// Keep a row complete: a bucket that a Bun-only route also spends must list [`BUN`], or the engine
/// would count it on its own and the budget would double.
pub const SPENDERS: &[(&str, &[&str])] = &[
	// `PATCH /api/watch/<id>`, `PUT /api/playlists/HL…/videos/<id>`, `POST /api/v1/auth/history/<id>`
	// (the engine spends it in the handler, Bun when it takes a request that fetches from YouTube).
	// Bun's too: a client reaches Bun's routes unspent with the legacy cookie
	("progress", &[BUN, "api:library", "api:invidious-auth"]),
	// `GET`/`PATCH /api/auth/pairings/<code>`; the pairing store lives in Bun's memory
	("pairing-code", &[BUN]),
	// Search, comments and suggestions reach YouTube
	("search", &[BUN]),
	("comments", &[BUN]),
	("search-suggestions", &[BUN]),
	// `POST /api/auth/refresh` only (the cookie refresh in Bun's middleware spends nothing). Bun's
	// too: a client reaches Bun's route unspent with the legacy cookie or a `%`-encoded path
	("refresh", &[BUN, "api:account"]),
	// `POST /api/auth/register`; the sign-up form registers too
	("register", &[BUN, "api:account"]),
	// The invitation buckets of a registration (`ip:<ip>:invitation`, its /48 and the instance's
	// short-code budget); the sign-up form and its invitation gate spend them too
	("invitation", &[BUN, "api:account"]),
	// The sign-in buckets (`signInIp`, `signInAccount` and their /48 variants) of `POST
	// /api/auth/sessions` and the password re-checks; the sign-in form and Basic auth spend them too
	("signin", &[BUN, "api:account"]),
];

/// Who a declared limit counts against (`RouteLimit.subject`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Subject {
	/// The signed-in user, or the client's IP when signed out.
	User,
	/// The client's IP whoever is signed in.
	Ip,
	/// The IP first, then the signed-in user.
	Both,
}

/// A rate limit a route declares (`RouteOptions.limit`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RouteLimit {
	/// The `LIMITS` rule's name (`progress`, `pairingCode`), which sizes the bucket.
	pub bucket: &'static str,
	pub subject: Subject,
	/// The bucket's name in its key; `bucket` by default.
	pub key: Option<&'static str>,
}

impl RouteLimit {
	#[must_use]
	pub const fn new(bucket: &'static str, subject: Subject) -> Self {
		Self {
			bucket,
			subject,
			key: None,
		}
	}

	/// A key name of its own (`{ key: 'comments' }`).
	#[must_use]
	pub const fn key(self, key: &'static str) -> Self {
		Self {
			key: Some(key),
			..self
		}
	}

	/// The bucket's name in its keys.
	#[must_use]
	pub fn name(&self) -> &'static str {
		self.key.unwrap_or(self.bucket)
	}

	/// The rule `LIMITS[bucket]`.
	#[must_use]
	pub fn rule(&self) -> Option<Rule> {
		rule_named(self.bucket)
	}

	/// `limitChecks`: the `(key, group)` pairs to spend, coarsest first, for `user_id` (signed in or
	/// not) and the client's address.
	#[must_use]
	pub fn checks(&self, user_id: Option<&str>, client_ip: &str) -> Vec<(String, String)> {
		let name = self.name();
		let ip = || {
			(
				format!("{}:{name}", subject_key(None, client_ip)),
				subject_group(None, client_ip),
			)
		};

		match (self.subject, user_id) {
			(Subject::Ip, _) | (_, None) => vec![ip()],
			(Subject::User, Some(id)) => vec![user_check(id, name)],
			(Subject::Both, Some(id)) => vec![ip(), user_check(id, name)],
		}
	}
}

fn user_check(user_id: &str, name: &str) -> (String, String) {
	(format!("user:{user_id}:{name}"), format!("user:{user_id}"))
}

/// One `[key, rule, group]` tuple of a `checkLimits` call that a handler builds itself, for the
/// keys a [`RouteLimit`] can't express (`signInAccountChecks`' `ip:<ip>:signin:<username>`, the
/// /48 variants, `instance:invitation-short-codes`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyedCheck {
	pub key: String,
	/// The `LIMITS` rule's name (`signInIp48`), which sizes the bucket.
	pub rule: &'static str,
	pub group: String,
}

impl KeyedCheck {
	#[must_use]
	pub fn new(key: impl Into<String>, rule: &'static str, group: impl Into<String>) -> Self {
		Self {
			key: key.into(),
			rule,
			group: group.into(),
		}
	}
}

/// The rule `LIMITS[name]`.
#[must_use]
pub fn rule_named(name: &str) -> Option<Rule> {
	rules::ALL
		.iter()
		.find(|(rule, _)| *rule == name)
		.map(|(_, rule)| *rule)
}

/// [`bun_request`] for [`KeyedCheck`]s.
#[must_use]
pub fn bun_request_keyed(checks: &[KeyedCheck]) -> String {
	let checks: Vec<[&str; 3]> = checks
		.iter()
		.map(|check| [check.key.as_str(), check.rule, check.group.as_str()])
		.collect();

	serde_json::json!({ "checks": checks }).to_string()
}

/// Which process counts a bucket.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner {
	Engine,
	Bun,
}

/// The owner of every bucket, decided once from the features the engine serves.
#[derive(Debug, Clone, Default)]
pub struct Owners {
	owners: HashMap<&'static str, Owner>,
}

impl Owners {
	/// Owners for an engine that serves `features`.
	#[must_use]
	pub fn new(features: &[String]) -> Self {
		let owners = SPENDERS
			.iter()
			.map(|(bucket, spenders)| {
				let engine = spenders
					.iter()
					.all(|spender| features.iter().any(|feature| feature == spender));

				(*bucket, if engine { Owner::Engine } else { Owner::Bun })
			})
			.collect();

		Self { owners }
	}

	/// Who owns the bucket named `name`. A bucket missing from [`SPENDERS`] stays Bun's: counting it
	/// here could double it.
	#[must_use]
	pub fn owner(&self, name: &str) -> Owner {
		self.owners.get(name).copied().unwrap_or(Owner::Bun)
	}
}

/// The JSON Bun's `POST /api/engine/limits` takes: `{"checks":[[key, bucket, group], …]}`.
#[must_use]
pub fn bun_request(limit: &RouteLimit, checks: &[(String, String)]) -> String {
	let checks: Vec<[&str; 3]> = checks
		.iter()
		.map(|(key, group)| [key.as_str(), limit.bucket, group.as_str()])
		.collect();

	serde_json::json!({ "checks": checks }).to_string()
}

/// The header on a request the engine forwards after spending Bun-owned buckets for it: the keys,
/// each percent-encoded as `encodeURIComponent` reads it, comma-separated.
pub const SPENT_HEADER: &str = "x-sousvide-spent";

/// The Bun-owned keys the engine spent for a request it hands to Bun, as a request extension (a
/// client can't set one) that the proxy turns into [`SPENT_HEADER`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SpentInBun(pub Vec<String>);

impl SpentInBun {
	/// [`SPENT_HEADER`]'s value. Every byte but `A–Z a–z 0–9 - _ . : / @` is `%XX`, so a key with a
	/// comma or any non-ASCII stays one item.
	#[must_use]
	pub fn header_value(&self) -> String {
		let mut value = String::new();

		for (index, key) in self.0.iter().enumerate() {
			if index > 0 {
				value.push(',');
			}

			for byte in key.bytes() {
				if byte.is_ascii_alphanumeric() || b"-_.:/@".contains(&byte) {
					value.push(char::from(byte));
				} else {
					let _ = write!(value, "%{byte:02X}");
				}
			}
		}

		value
	}
}

/// Bun's answer on its limits socket: `ok`, the `Retry-After` seconds, or `None` for anything else
/// (`bad`).
#[must_use]
pub fn socket_answer(line: &str) -> Option<Option<u64>> {
	if line == "ok" {
		return Some(None);
	}

	line.parse().ok().map(Some)
}

/// Bun's answer: `{"retryAfter": <seconds> | null}`.
#[must_use]
pub fn bun_answer(body: &[u8]) -> Option<Option<u64>> {
	let value: serde_json::Value = serde_json::from_slice(body).ok()?;
	let retry = value.get("retryAfter")?;

	if retry.is_null() {
		return Some(None);
	}

	retry.as_u64().map(Some)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn a_bucket_is_bun_s_unless_the_engine_serves_every_spender() {
		let all: Vec<String> = ["api:library", "api:invidious-auth", "api:hidden"]
			.iter()
			.map(|s| (*s).to_owned())
			.collect();
		let owners = Owners::new(&all);

		assert_eq!(owners.owner("search"), Owner::Bun);
		assert_eq!(owners.owner("unlisted"), Owner::Bun);
	}

	#[test]
	fn a_bucket_a_client_can_take_to_bun_unspent_is_bun_s() {
		let every_area: Vec<String> = crate::api::areas::AREAS
			.iter()
			.map(|area| area.feature.to_owned())
			.collect();

		// `POST /api/auth/refresh` or a History write with `Cookie: session=x` is Bun's whatever the
		// engine serves
		assert_eq!(Owners::new(&every_area).owner("refresh"), Owner::Bun);
		assert_eq!(Owners::new(&every_area).owner("progress"), Owner::Bun);
	}

	#[test]
	fn every_spender_is_bun_or_an_api_area() {
		for (bucket, spenders) in SPENDERS {
			assert!(!spenders.is_empty(), "{bucket}");
			for spender in *spenders {
				assert!(
					*spender == BUN || spender.starts_with("api:"),
					"{bucket}: {spender}"
				);
			}
		}
	}

	#[test]
	fn checks_are_the_keys_route_options_builds() {
		let progress = RouteLimit::new("progress", Subject::User);
		assert_eq!(
			progress.checks(Some("u1"), "1.2.3.4"),
			[("user:u1:progress".to_owned(), "user:u1".to_owned())]
		);
		assert_eq!(
			progress.checks(None, "2001:db8:1:2:3::4"),
			[(
				"ip:2001:db8:1:2::/64:progress".to_owned(),
				"ip:2001:db8:1::/48".to_owned()
			)]
		);
		let pairing = RouteLimit::new("pairingCode", Subject::Both).key("pairing-code");
		assert_eq!(
			pairing.checks(Some("u1"), "1.2.3.4"),
			[
				(
					"ip:1.2.3.4:pairing-code".to_owned(),
					"ip:1.2.3.4".to_owned()
				),
				("user:u1:pairing-code".to_owned(), "user:u1".to_owned())
			]
		);
		assert!(pairing.rule().is_some());
		assert_eq!(
			bun_request(&pairing, &pairing.checks(Some("u1"), "1.2.3.4")),
			r#"{"checks":[["ip:1.2.3.4:pairing-code","pairingCode","ip:1.2.3.4"],["user:u1:pairing-code","pairingCode","user:u1"]]}"#
		);
	}

	#[test]
	fn keyed_checks_carry_their_own_keys() {
		let checks = [
			KeyedCheck::new("ip:1.2.3.4:signin", "signInIp", "ip:1.2.3.4"),
			KeyedCheck::new("ip:1.2.3.4:signin:alice", "signInAccount", "ip:1.2.3.4"),
		];
		assert!(checks.iter().all(|check| rule_named(check.rule).is_some()));
		assert_eq!(
			bun_request_keyed(&checks),
			r#"{"checks":[["ip:1.2.3.4:signin","signInIp","ip:1.2.3.4"],["ip:1.2.3.4:signin:alice","signInAccount","ip:1.2.3.4"]]}"#
		);
		assert_eq!(rule_named("nope"), None);
	}

	#[test]
	fn spent_keys_stay_one_item_each() {
		let spent = SpentInBun(vec![
			"user:u1:progress".to_owned(),
			"ip:2001:db8:1:2::/64:signin:a,b é".to_owned(),
		]);

		assert_eq!(
			spent.header_value(),
			"user:u1:progress,ip:2001:db8:1:2::/64:signin:a%2Cb%20%C3%A9"
		);
		assert_eq!(SpentInBun::default().header_value(), "");
	}

	#[test]
	fn reads_bun_s_socket_answer() {
		assert_eq!(socket_answer("ok"), Some(None));
		assert_eq!(socket_answer("5"), Some(Some(5)));
		assert_eq!(socket_answer("bad"), None);
		assert_eq!(socket_answer(""), None);
	}

	#[test]
	fn reads_bun_s_answer() {
		assert_eq!(bun_answer(br#"{"retryAfter":null}"#), Some(None));
		assert_eq!(bun_answer(br#"{"retryAfter":3}"#), Some(Some(3)));
		assert_eq!(bun_answer(b"nope"), None);
	}
}
