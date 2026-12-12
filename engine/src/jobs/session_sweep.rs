//! `session-sweep`: deletes sessions and Invidious API tokens nobody can use any more, as
//! `sweepSessions` (`src/server/auth/tokens.ts`) and `sweepApiTokens`
//! (`src/server/auth/invidious/api-tokens.ts`) do, daily.
//!
//! A session goes when its absolute expiry passed, when it sat idle longer than its client's idle
//! lifetime (`coalesce(lastUsedAt, createdAt)`; a client the app doesn't know has none), or when it
//! was revoked longer ago than an access token minted before the revocation can live. Its refresh
//! tokens go with it (`ON DELETE CASCADE`; the writer has foreign keys on). An API token goes after
//! 180 idle days, at its expiry, or a day after it was revoked. Unlike the TS job, a failure is
//! returned to the runner instead of only being logged (audit 05).

use std::time::Duration;

use super::{JobError, JobReport};
use crate::auth::access::{ACCESS_TTL_SECONDS, CLOCK_TOLERANCE_SECONDS};
use crate::db::{Database, DbError};

/// The job's name, and its feature `jobs:session-sweep`.
pub const NAME: &str = "session-sweep";

/// Daily.
pub const INTERVAL: Duration = Duration::from_hours(24);

const DAY_MS: i64 = 86_400_000;

/// `LIFETIMES[client].idleMs`, for each client in `CLIENTS`.
pub const IDLE_MS: [(&str, i64); 3] = [
	("web", 30 * DAY_MS),
	("ios", 90 * DAY_MS),
	("tvos", 90 * DAY_MS),
];

/// `REVOKED_WINDOW_MS`: a revoked session's access token can't outlive its expiry plus the
/// verification tolerance.
pub const REVOKED_WINDOW_MS: i64 =
	(ACCESS_TTL_SECONDS.cast_signed() + CLOCK_TOLERANCE_SECONDS) * 1000;

/// `API_TOKEN_IDLE_MS`.
pub const API_TOKEN_IDLE_MS: i64 = 180 * DAY_MS;

/// How long a revoked API token is kept.
pub const API_TOKEN_REVOKED_MS: i64 = DAY_MS;

/// Runs the sweep at `now_ms`: the rows removed are the report's `count`.
///
/// # Errors
///
/// When either delete fails.
pub async fn run(db: &Database, now_ms: u64) -> Result<JobReport, JobError> {
	let now = i64::try_from(now_ms).unwrap_or(i64::MAX);

	// The statement drizzle builds for `sweepSessions`, with the same comparisons
	let sessions = db
		.write(move |connection| {
			let removed = connection
				.prepare_cached(
					"DELETE FROM sessions WHERE expiresAt < ?1
					OR (client = 'web' AND coalesce(lastUsedAt, createdAt) < ?2)
					OR (client = 'ios' AND coalesce(lastUsedAt, createdAt) < ?3)
					OR (client = 'tvos' AND coalesce(lastUsedAt, createdAt) < ?4)
					OR revokedAt < ?5",
				)?
				.execute(rusqlite::params![
					now,
					now - IDLE_MS[0].1,
					now - IDLE_MS[1].1,
					now - IDLE_MS[2].1,
					now - REVOKED_WINDOW_MS,
				])?;
			Ok::<_, DbError>(removed)
		})
		.await?;

	let tokens = db
		.write(move |connection| {
			let removed = connection
				.prepare_cached(
					"DELETE FROM api_tokens WHERE lastUsedAt < ?1 OR expiresAt < ?2 OR revokedAt < ?3",
				)?
				.execute(rusqlite::params![
					now - API_TOKEN_IDLE_MS,
					now,
					now - API_TOKEN_REVOKED_MS,
				])?;
			Ok::<_, DbError>(removed)
		})
		.await?;

	Ok(JobReport {
		count: u64::try_from(sessions + tokens).unwrap_or(u64::MAX),
		details: vec![
			("sessions", sessions.to_string()),
			("apiTokens", tokens.to_string()),
		],
		..JobReport::default()
	})
}
