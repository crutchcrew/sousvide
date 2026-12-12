//! `feed-events-prune`: the port of the daily job in `packages/app/src/features/feed/server/jobs.ts`
//! (`pruneFeedEvents` in `prune-events.ts`). It deletes the per-user `feed_events` impressions shown
//! more than 30 days ago (`shownAt < now - 30 days`: a row exactly at the cutoff stays); the daily
//! aggregates in `feed_metrics_daily` are kept. When it removed anything it logs, as the app does:
//!
//! ```text
//! [jobs] feed-events-prune: removed 1234 old feed events
//! ```
//!
//! The app deletes them in one statement, which holds SQLite's write lock for as long as the delete
//! takes. Here a reader finds the old rows in id order (no index starts with `shownAt`, and ids grow
//! with time, so the oldest come first), and the writer deletes them 500 at a time by id, each batch
//! in its own short `BEGIN IMMEDIATE` transaction that rechecks `shownAt`.
//!
//! A failure is returned as [`JobError`]; the runner logs `[jobs] feed-events-prune failed: …`, the
//! line the app's job wrote itself. Unlike the app, which caught it, the runner then counts it in
//! `sousvide_job_failures_total`.

use std::time::Instant;

use rusqlite::params;
use serde_json::Map;

use super::cache_prune::{DAY_MS, WriteLocks, json_array, log, sql_limit, sql_ms};
use super::{JobError, JobReport};
use crate::db::{Database, DbError};

/// Impressions older than this are deleted.
const RETENTION_MS: i64 = 30 * DAY_MS;

/// Rows per delete.
const BATCH_SIZE: usize = 500;

/// Old rows after `?1`, in id order. `NOT INDEXED` keeps it on the rowid: every index starts with
/// `userId`, so any of them would mean a skip-scan per user and a sort.
const OLD_EVENTS: &str = "SELECT id FROM feed_events NOT INDEXED \
	WHERE id > ?1 AND shownAt < ?2 ORDER BY id LIMIT ?3";

const DELETE_EVENTS: &str = "DELETE FROM feed_events \
	WHERE id IN (SELECT value FROM json_each(?1)) AND shownAt < ?2";

/// The job's name, and its feature `jobs:feed-events-prune`.
pub const NAME: &str = "feed-events-prune";

/// Daily, as the app registers it.
pub const INTERVAL: std::time::Duration = std::time::Duration::from_hours(24);

/// Runs `feed-events-prune` as of `now_ms` (milliseconds since the epoch).
///
/// # Errors
///
/// The first database error; batches already deleted stay deleted.
pub async fn run(database: &Database, now_ms: u64) -> Result<JobReport, JobError> {
	let started = Instant::now();
	let (removed, locks) = prune(database, now_ms).await?;

	if removed > 0 {
		log(format_args!(
			"[jobs] feed-events-prune: removed {removed} old feed events"
		));
	}

	let mut stats = Map::new();
	stats.insert("count".into(), removed.into());
	stats.insert(
		"ms".into(),
		u64::try_from(started.elapsed().as_millis())
			.unwrap_or(u64::MAX)
			.into(),
	);
	locks.report(&mut stats);

	// Both jobs log their own lines, as the app's do, so the runner's count line stays quiet
	Ok(JobReport {
		count: 0,
		details: Vec::new(),
		stats,
		counters: Vec::new(),
	})
}

/// The job's deletions without its log line: the rows removed and how the write lock was held.
///
/// # Errors
///
/// As [`run`].
pub(crate) async fn prune(database: &Database, now_ms: u64) -> Result<(u64, WriteLocks), DbError> {
	let cutoff = sql_ms(now_ms) - RETENTION_MS;
	let mut locks = WriteLocks::default();
	let mut removed = 0;
	let mut cursor = i64::MIN;

	loop {
		let ids = database
			.read(move |connection| {
				let mut statement = connection.prepare_cached(OLD_EVENTS)?;
				let rows = statement
					.query_map(params![cursor, cutoff, sql_limit(BATCH_SIZE)], |row| {
						row.get(0)
					})?
					.collect::<Result<Vec<i64>, _>>()?;
				Ok::<_, DbError>(rows)
			})
			.await?;

		let Some(&last) = ids.last() else {
			break;
		};
		let batch = json_array(&ids);

		let changes = locks
			.run(database, move |tx| {
				Ok(tx
					.prepare_cached(DELETE_EVENTS)?
					.execute(params![batch, cutoff])?)
			})
			.await?;
		removed += u64::try_from(changes).unwrap_or(u64::MAX);

		if ids.len() < BATCH_SIZE {
			break;
		}

		cursor = last;
	}

	Ok((removed, locks))
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::jobs::cache_prune::tests::{TestDb, ok};

	const NOW: u64 = 1_800_000_000_000;

	fn insert_event(db: &TestDb, id: i64, shown_at: i64) {
		db.exec(&format!(
			"INSERT INTO feed_events (id, userId, videoId, channelId, source, position, shownAt) \
			 VALUES ({id}, 'u1', 'v{id}', 'UCc', 'subscriptions', 0, {shown_at})"
		));
	}

	#[tokio::test(flavor = "multi_thread")]
	async fn removes_events_older_than_thirty_days_and_keeps_the_cutoff() {
		let db = TestDb::new("feed-events").await;
		db.exec(
			"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES ('u1', 'one', 'x', 0, 0)",
		);
		let cutoff = sql_ms(NOW) - RETENTION_MS;

		// The audit's four impressions: one a millisecond too old, one exactly at the cutoff, two newer
		insert_event(&db, 1, cutoff - 1);
		insert_event(&db, 2, cutoff);
		insert_event(&db, 3, cutoff + 1);
		insert_event(&db, 4, sql_ms(NOW));

		// Over two batches, with new rows between old ones
		for id in 10..1_210 {
			insert_event(
				&db,
				id,
				if id % 3 == 0 {
					cutoff + id
				} else {
					cutoff - id
				},
			);
		}

		let report = ok(run(&db.database, NOW).await);
		let left: Vec<i64> = db.column("SELECT id FROM feed_events ORDER BY id");
		let expected: Vec<i64> = [2, 3, 4]
			.into_iter()
			.chain((10..1_210).filter(|id| id % 3 == 0))
			.collect();

		assert_eq!(left, expected);
		assert_eq!(report.stats["count"], 1 + 800);
		assert_eq!(report.stats["writeTransactions"], 2);
		assert_eq!(report.count, 0);

		// Nothing left to do: no write at all
		let again = ok(run(&db.database, NOW).await);
		assert_eq!(again.stats["count"], 0);
		assert_eq!(again.stats["writeTransactions"], 0);
	}
}
