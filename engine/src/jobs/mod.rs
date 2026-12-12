//! The engine's background jobs (feature `jobs:<name>`), ported from
//! `packages/app/src/server/jobs/runner.ts` and the jobs it runs.
//!
//! # Writing a job
//!
//! A job is one async function with this shape, in its own module under `src/jobs/`:
//!
//! ```ignore
//! pub async fn run(db: &Database, now_ms: u64) -> Result<JobReport, JobError>
//! ```
//!
//! - `db` is the engine's shared handle ([`crate::db`]). Do every SQLite call through it
//!   (`db.read`, `db.write`, `db.transaction`): those run on tokio's blocking pool, never on an async
//!   worker thread. Write with `db.transaction` (`BEGIN IMMEDIATE`), and keep each transaction short:
//!   Bun waits for the write lock while one is open.
//! - `now_ms` is the wall clock in Unix milliseconds ([`crate::unix_ms`] in production, a fixed
//!   value in tests), what the TS job reads from `Date.now()`.
//! - Return [`JobReport`] when the run did its work: `count` is the number of items it handled (rows
//!   deleted, files removed), logged as the TS runner logs it when it is above zero. Return
//!   [`JobError`] when any part of it failed, **after** finishing the parts that don't depend on the
//!   failed one (audit 05): the runner counts the run as failed, which is what
//!   `sousvide_job_failures_total` and `sousvide_job_consecutive_failures` (and the alert on them)
//!   report. Never log-and-swallow an error inside a job.
//!
//! Then give it a feature: add `jobs:<name>` to `ENGINE_FEATURES` (`src/config.rs`) and an arm to
//! [`job`] below. Bun's `registerJob` stands down for every job the engine owns
//! (`engineOwns('jobs:<name>')`), and the bench trigger (`POST /api/bench/jobs/<name>`) dispatches
//! by name through the [`Runner`], so neither needs more wiring.

pub mod backup;
pub mod cache_prune;
pub mod db_maintenance;
pub mod feed_events_prune;
mod runner;
pub mod session_sweep;

use std::fmt;
use std::path::PathBuf;

use crate::db::{Database, DbError};

pub use self::runner::{
	CounterTotal, DelayFuture, Job, JobFuture, JobStats, LEASE_NAME, LEASE_TTL, Lease, Runner,
	STOP_WAIT, Stopping,
};

/// What a successful run did.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct JobReport {
	/// Items the run handled (rows deleted, files pruned). Above zero, the runner logs
	/// `[jobs] <name>: ms=<duration> count=<count>`, as `runner.ts` does.
	pub count: u64,
	/// More `key=value` fields for that log line (`path`, `pruned`, …), in order.
	pub details: Vec<(&'static str, String)>,
	/// Increments of the job's own counters, which the runner adds to `/metrics` (for instance
	/// `cache-prune`'s `sousvide_cache_pruned_rows_total{table}`). Zero increments still create the
	/// series, as `counter.inc(0, …)` does in `metrics.ts`.
	pub counters: Vec<CounterAdd>,
	/// The run's own numbers, camelCase as the app names them (`videoDetails`, `longestWriteMs`, …),
	/// for tests and tools; the runner doesn't log them.
	pub stats: serde_json::Map<String, serde_json::Value>,
}

impl JobReport {
	/// A report of `count` items and nothing else.
	#[must_use]
	pub fn count(count: u64) -> Self {
		Self {
			count,
			..Self::default()
		}
	}
}

/// One increment of a job's counter.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CounterAdd {
	/// The full series name, `sousvide_` prefix included (`sousvide_cache_pruned_rows_total`).
	pub name: &'static str,
	/// Its labels (`[("table", "videos".into())]`).
	pub labels: Vec<(&'static str, String)>,
	pub value: u64,
}

/// Why a run failed. The message ends up in the job's `lastError` and in the log.
#[derive(Debug)]
pub enum JobError {
	/// A database call failed.
	Db(DbError),
	/// A file operation failed; `context` says which (`create /data/backups`).
	Io {
		context: String,
		source: std::io::Error,
	},
	/// Any other failure, already described (a failed integrity check).
	Failed(String),
	/// The engine is shutting down and the run stopped part way, leaving nothing half done.
	Stopped,
}

impl JobError {
	/// A [`JobError::Io`] for `source`, while doing `context`.
	pub fn io(context: impl Into<String>, source: std::io::Error) -> Self {
		Self::Io {
			context: context.into(),
			source,
		}
	}
}

impl fmt::Display for JobError {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		match self {
			Self::Db(error) => write!(f, "{error}"),
			Self::Io { context, source } => write!(f, "cannot {context}: {source}"),
			Self::Failed(message) => f.write_str(message),
			Self::Stopped => f.write_str("stopped by shutdown"),
		}
	}
}

impl std::error::Error for JobError {
	fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
		match self {
			Self::Db(error) => Some(error),
			Self::Io { source, .. } => Some(source),
			Self::Failed(_) | Self::Stopped => None,
		}
	}
}

impl From<DbError> for JobError {
	fn from(error: DbError) -> Self {
		Self::Db(error)
	}
}

impl From<rusqlite::Error> for JobError {
	fn from(error: rusqlite::Error) -> Self {
		Self::Db(DbError::from(error))
	}
}

/// What the jobs need from the engine, for [`job`].
#[derive(Debug, Clone)]
pub struct JobContext {
	/// The engine's shared database handle.
	pub db: Database,
	/// `SOUSVIDE_BACKUP_DIR`, resolved as the app resolves it.
	pub backup_dir: PathBuf,
	/// The runner's shutdown signal.
	pub stopping: Stopping,
}

/// The job behind feature `jobs:<name>`, or `None` for a name the engine doesn't run.
#[must_use]
pub fn job(name: &str, context: &JobContext) -> Option<Job> {
	let db = context.db.clone();

	match name {
		db_maintenance::NAME => Some(db_maintenance::job(
			db,
			context.backup_dir.clone(),
			context.stopping.clone(),
		)),
		// The shape of a plain `run(db, now_ms)` job
		session_sweep::NAME => Some(Job::new(
			session_sweep::NAME,
			session_sweep::INTERVAL,
			move || {
				let db = db.clone();
				async move { session_sweep::run(&db, crate::unix_ms()).await }
			},
		)),
		cache_prune::NAME => Some(Job::new(
			cache_prune::NAME,
			cache_prune::INTERVAL,
			move || {
				let db = db.clone();
				async move { cache_prune::run(&db, crate::unix_ms()).await }
			},
		)),
		feed_events_prune::NAME => Some(Job::new(
			feed_events_prune::NAME,
			feed_events_prune::INTERVAL,
			move || {
				let db = db.clone();
				async move { feed_events_prune::run(&db, crate::unix_ms()).await }
			},
		)),
		_ => None,
	}
}
