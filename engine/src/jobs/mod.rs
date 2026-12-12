// TEMPORARY: replaced by M2.b's runner at merge
//! The engine's background jobs. This file holds only what the jobs below need to compile and be
//! tested on their own; M2.b's runner (scheduling, the job metrics, `POST /api/bench/jobs/<name>`)
//! replaces it, keeping `JobReport` and `JobError` for the jobs to return.

pub mod cache_prune;
pub mod feed_events_prune;

use std::fmt;

use crate::db::DbError;

/// What a finished run reports to the runner.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct JobReport {
	/// The count the runner's own `[jobs] <name>: ms=… count=…` line shows. `None` when the job logs
	/// its own lines instead, as both of these do (the app's `tick()` wrapper returns nothing).
	pub count: Option<u64>,
	/// The run's numbers, camelCase as the app names them (`videoDetails`, `longestWriteMs`, …).
	pub stats: serde_json::Map<String, serde_json::Value>,
	/// Counter increments for the runner to apply to `/metrics`, after a successful run.
	pub counters: Vec<CounterIncrement>,
}

/// `sousvide_<name>{labels} += value`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CounterIncrement {
	/// Without the `sousvide_` prefix, as the app's `counter()` takes it.
	pub name: &'static str,
	pub help: &'static str,
	pub labels: Vec<(&'static str, &'static str)>,
	pub value: u64,
}

/// Why a run failed. The runner logs it as the app's runner does: `[jobs] <name> failed: <error>`.
#[derive(Debug)]
pub struct JobError(pub DbError);

impl fmt::Display for JobError {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		self.0.fmt(f)
	}
}

impl std::error::Error for JobError {
	fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
		Some(&self.0)
	}
}

impl From<DbError> for JobError {
	fn from(error: DbError) -> Self {
		Self(error)
	}
}
