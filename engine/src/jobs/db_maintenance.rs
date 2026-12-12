//! `db-maintenance`: the daily `PRAGMA optimize`, WAL checkpoint and backup of
//! `packages/app/src/server/jobs/index.ts`.
//!
//! The steps are independent: a failed pragma doesn't skip the backup. Once both ran, any failure
//! fails the run (audit 05: TS logged a failed backup and reported success, so
//! `sousvide_job_consecutive_failures` and its alert never saw it).
//!
//! - `PRAGMA optimize=0x10002` on the engine's writer. TS ran plain `optimize` on Bun's connection,
//!   which had run the app's queries; the engine's writer hasn't, so the `0x10000` bit makes SQLite
//!   check every table, as its docs advise for a long-lived connection. It analyzes only tables whose
//!   statistics are missing or stale, with SQLite's built-in analysis limit.
//! - The WAL checkpoint, in two steps so it never holds the write lock while it waits:
//!   `wal_checkpoint(PASSIVE)` copies what it can without the write lock, then
//!   `wal_checkpoint(TRUNCATE)` runs with the busy timeout off. TS ran `TRUNCATE` with Bun's
//!   5 s busy timeout, which in one process blocked nothing else; here Bun is another process, and a
//!   `TRUNCATE` waiting for a reader holds the write lock while it waits, so Bun's writes would wait
//!   the same 5 s and then fail with `SQLITE_BUSY`. A reader or writer in the way makes the second
//!   step give up at once; that is logged, not failed (TS ignored the result), and the shutdown's
//!   `TRUNCATE` runs after Bun exited.
//! - The backup ([`super::backup`]), on a blocking thread.
//!
//! The first run is aligned with the newest backup on disk ([`super::backup::first_delay`]).

use std::path::{Path, PathBuf};
use std::time::Duration;

use super::backup;
use super::{Job, JobError, JobReport, Stopping};
use crate::db::{Database, DbError};

/// The job's name, and its feature `jobs:db-maintenance`.
pub const NAME: &str = "db-maintenance";

/// Daily.
pub const INTERVAL: Duration = Duration::from_hours(24);

/// `optimize` checking every table, not only those this connection queried.
const OPTIMIZE: &str = "PRAGMA optimize=0x10002";

/// `PRAGMA wal_checkpoint(<mode>)`: busy, frames in the WAL, frames checkpointed.
fn checkpoint(connection: &rusqlite::Connection, mode: &str) -> rusqlite::Result<(i64, i64, i64)> {
	connection.query_row(&format!("PRAGMA wal_checkpoint({mode})"), [], |row| {
		Ok((row.get(0)?, row.get(1)?, row.get(2)?))
	})
}

/// The pragmas: optimize, then the checkpoint (module docs). `Some` with the frames left when a
/// reader or a writer kept the checkpoint from finishing.
async fn pragmas(db: &Database) -> Result<Option<(i64, i64)>, JobError> {
	let (busy, log, done) = db
		.write(|connection| {
			connection.execute_batch(OPTIMIZE)?;
			checkpoint(connection, "PASSIVE")?;

			// No waiting: a waiting TRUNCATE would hold the write lock against Bun
			connection.busy_timeout(Duration::ZERO)?;
			let truncated = checkpoint(connection, "TRUNCATE");
			connection.busy_timeout(crate::db::BUSY_TIMEOUT)?;

			Ok::<_, DbError>(truncated?)
		})
		.await?;

	Ok((busy != 0).then_some((done, log)))
}

/// One run: the pragmas, then the backup into `backup_dir`.
///
/// # Errors
///
/// When the pragmas or the backup failed (both are attempted).
pub async fn run(
	db: &Database,
	backup_dir: &Path,
	now_ms: u64,
	stopping: &Stopping,
) -> Result<JobReport, JobError> {
	let mut failures = Vec::new();

	match pragmas(db).await {
		Ok(None) => {}
		Ok(Some((done, log))) => eprintln!(
			"[jobs] {NAME}: the WAL checkpoint could not finish ({done} of {log} frames): a reader or a writer was in the way"
		),
		Err(error) => {
			eprintln!("[jobs] {NAME}: pragma failed: {error}");
			failures.push(format!("pragma: {error}"));
		}
	}

	let started = std::time::Instant::now();
	let mut report = JobReport::default();

	match backup::run(db, backup_dir, now_ms, stopping).await {
		Ok(outcome) => {
			let line = format!(
				"[jobs] backup: path={} integrity=true pruned={} bytes={} ms={}",
				outcome.path.display(),
				outcome.pruned,
				outcome.bytes,
				started.elapsed().as_millis()
			);
			let mut out = std::io::stdout().lock();
			let _ = std::io::Write::write_all(&mut out, format!("{line}\n").as_bytes());
			report.details = vec![
				("backup", outcome.path.display().to_string()),
				("pruned", outcome.pruned.to_string()),
			];
		}
		Err(JobError::Stopped) if failures.is_empty() => return Err(JobError::Stopped),
		Err(error) => {
			eprintln!("[jobs] backup failed: {error}");
			failures.push(format!("backup: {error}"));
		}
	}

	if failures.is_empty() {
		Ok(report)
	} else {
		Err(JobError::Failed(failures.join("; ")))
	}
}

/// The job, for the runner: daily, first run aligned with the newest backup in `backup_dir`.
#[must_use]
pub fn job(db: Database, backup_dir: PathBuf, stopping: Stopping) -> Job {
	let delay_dir = backup_dir.clone();

	Job::new(NAME, INTERVAL, move || {
		let (db, dir, stopping) = (db.clone(), backup_dir.clone(), stopping.clone());
		async move { run(&db, &dir, crate::unix_ms(), &stopping).await }
	})
	.first_delay(move || {
		let dir = delay_dir.clone();
		async move {
			tokio::task::spawn_blocking(move || {
				backup::first_delay(&dir, INTERVAL, crate::unix_ms())
			})
			.await
			.map_err(|error| JobError::Db(DbError::Task(error.to_string())))?
		}
	})
}
