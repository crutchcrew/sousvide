//! Password checks that count as sign-in attempts: `POST /api/auth/sessions` (`attemptSignIn`),
//! and the re-check before a password change or an account deletion (`requireRecentAuth`).
//!
//! Both spend the sign-in buckets (Bun's: the sign-in form and Basic auth spend them too) and go
//! through the sign-in backoff, which lives in Bun's memory. Bun reserves the attempt before it
//! verifies; the engine verifies first and then reports the outcome in one call
//! (`POST /api/engine/signin-attempt`), which reserves and settles it at once. A locked pair answers
//! 429 either way and learns nothing from the password, and a failure is counted, and logged for
//! fail2ban on Bun's stderr, exactly once. The one difference: the engine spends an argon2 run on a
//! request that turns out locked, where Bun refuses it before hashing.

use serde::Deserialize;

use crate::api::HttpError;
use crate::api::limits::KeyedCheck;
use crate::net::client_addr::{ip_key, ip_key48};

use super::Ctx;
use super::password::{self, Busy};

/// The `SPENDERS` row of the sign-in buckets.
const SIGNIN: &str = "signin";

/// `signInIpChecks(address)`: its /64 (or IPv4), and its /48.
fn ip_checks(address: &str) -> Vec<KeyedCheck> {
	let ip = ip_key(address);
	let net = ip_key48(address);
	let mut checks = vec![KeyedCheck::new(
		format!("ip:{ip}:signin"),
		"signInIp",
		format!("ip:{net}"),
	)];

	if net != ip {
		checks.push(KeyedCheck::new(
			format!("ip:{net}:signin"),
			"signInIp48",
			format!("ip:{net}"),
		));
	}

	checks
}

/// `signInAccountChecks(address, username)`.
fn account_checks(address: &str, username: &str) -> Vec<KeyedCheck> {
	let ip = ip_key(address);
	let net = ip_key48(address);
	let mut checks = vec![KeyedCheck::new(
		format!("ip:{ip}:signin:{username}"),
		"signInAccount",
		format!("ip:{net}"),
	)];

	if net != ip {
		checks.push(KeyedCheck::new(
			format!("ip:{net}:signin:{username}"),
			"signInAccount48",
			format!("ip:{net}"),
		));
	}

	checks
}

/// What a password check came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Attempt {
	Ok,
	Invalid,
	/// Over a limit or locked by the backoff: 429 with this `Retry-After`.
	Limited(u64),
	/// The password queue was full: 503.
	Busy,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Report {
	retry_after: Option<u64>,
}

/// Reports one check to Bun's backoff; `Some(seconds)` when the pair is locked. Runs as a task of
/// its own, so a client that leaves can't cancel it between Bun's reserve and its settlement.
async fn report(ctx: &Ctx, username: &str, outcome: &str) -> Result<Option<u64>, HttpError> {
	let body =
		serde_json::json!({ "username": username, "ip": ctx.client_ip(), "outcome": outcome })
			.to_string();
	let (status, answer) = ctx
		.bun_post("/api/engine/signin-attempt", body)
		.await
		.map_err(|error| {
			HttpError::internal(format!("cannot report a sign-in attempt: {error}"))
		})?;

	if status != http::StatusCode::OK {
		return Err(HttpError::internal(format!(
			"the sign-in backoff answered {status}"
		)));
	}

	serde_json::from_slice::<Report>(&answer)
		.map(|report| report.retry_after)
		.map_err(HttpError::internal)
}

/// Verifies `plain` against `stored` (the dummy hash when there is no account) through the queue,
/// then reports the outcome.
async fn check(
	ctx: &Ctx,
	username: &str,
	stored: Option<String>,
	plain: String,
	verify_missing: bool,
) -> Result<Attempt, HttpError> {
	let verified = match stored {
		Some(stored) => password::verify_queued(plain, stored).await,
		// `signIn` verifies an unknown username against the dummy hash, so it costs the same time
		None if verify_missing => password::verify_queued(plain, password::dummy_hash().to_owned())
			.await
			.map(|_| false),
		None => Ok(false),
	};
	let outcome = match verified {
		Ok(true) => "ok",
		Ok(false) => "failed",
		Err(Busy) => "busy",
	};

	if let Some(retry_after) = report(ctx, username, outcome).await? {
		return Ok(Attempt::Limited(retry_after));
	}

	Ok(match verified {
		Ok(true) => Attempt::Ok,
		Ok(false) => Attempt::Invalid,
		Err(Busy) => Attempt::Busy,
	})
}

/// `attemptSignIn` for `POST /api/auth/sessions`: the IP checks, the account checks, the backoff and
/// the password. `username` is normalized and cut to 64 characters; `stored` is that account's
/// argon2 hash, `None` when there is no such account.
pub async fn attempt_sign_in(
	ctx: &Ctx,
	username: &str,
	stored: Option<String>,
	plain: String,
) -> Result<Attempt, HttpError> {
	let raw_ip = ctx.client_ip().to_owned();

	if let Some(retry_after) = ctx.spend_keyed(SIGNIN, ip_checks(&raw_ip)).await? {
		return Ok(Attempt::Limited(retry_after));
	}

	if let Some(retry_after) = ctx
		.spend_keyed(SIGNIN, account_checks(&raw_ip, username))
		.await?
	{
		return Ok(Attempt::Limited(retry_after));
	}

	check(ctx, username, stored, plain, true).await
}

/// `requireRecentAuth(user, password)`: the same buckets and backoff, keyed by the signed-in
/// account's username, against its stored hash (`None` when the row is gone).
pub async fn require_recent_auth(
	ctx: &Ctx,
	username: &str,
	stored: Option<String>,
	plain: String,
) -> Result<Attempt, HttpError> {
	let raw_ip = ctx.client_ip().to_owned();
	let mut checks = ip_checks(&raw_ip);
	checks.extend(account_checks(&raw_ip, username));

	if let Some(retry_after) = ctx.spend_keyed(SIGNIN, checks).await? {
		return Ok(Attempt::Limited(retry_after));
	}

	check(ctx, username, stored, plain, false).await
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn keys_match_the_app_s() {
		let v4: Vec<_> = account_checks("203.0.113.5", "alice")
			.into_iter()
			.map(|check| (check.key, check.rule, check.group))
			.collect();
		assert_eq!(
			v4,
			[(
				String::from("ip:203.0.113.5:signin:alice"),
				"signInAccount",
				String::from("ip:203.0.113.5")
			)]
		);

		let v6: Vec<_> = ip_checks("2001:db8:1:2:3:4:5:6")
			.into_iter()
			.map(|check| (check.key, check.rule, check.group))
			.collect();
		assert_eq!(
			v6,
			[
				(
					String::from("ip:2001:db8:1:2::/64:signin"),
					"signInIp",
					String::from("ip:2001:db8:1::/48")
				),
				(
					String::from("ip:2001:db8:1::/48:signin"),
					"signInIp48",
					String::from("ip:2001:db8:1::/48")
				),
			]
		);
	}
}
