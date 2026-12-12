//! The scheduler: `packages/app/src/server/jobs/runner.ts`, on tokio.
//!
//! - **Registration.** [`Runner::register`] takes a [`Job`]: a name, an interval, an optional jitter
//!   (default ±10% of the interval) and an optional first delay, which may be computed (the backup's
//!   first run is aligned with the newest backup on disk).
//! - **Scheduling.** [`Runner::start`] gives each job its own task: wait the first delay (or the
//!   jittered interval), run, then wait a fresh jittered interval *after the run finished*, so a slow
//!   run pushes the next one back instead of piling up. A first delay that fails falls back to the
//!   jittered interval and logs `failed to determine first delay`, as in TS.
//! - **No overlap.** Each job has a gate: a scheduled run and a [`Runner::run_now`] (the bench
//!   trigger) of the same job never run at once; the later one waits for the earlier. (TS's
//!   `runJobNow` could overlap a scheduled run; nothing in TS relied on that.) A run is a task of
//!   the runner's own, so a caller that stops waiting (a client that hung up on the bench trigger)
//!   leaves it holding its gate and counted for [`Runner::stop`] until it ends.
//! - **Leadership.** Every run first takes the `engine-jobs` lease in `job_leases`, the table and the
//!   compare-and-set `acquireLease` uses, with a 10-minute TTL, so two engines on one database
//!   (a rolling restart) don't run the same job at once. Bun keeps its own `jobs` lease for the
//!   jobs it still runs: the two never wait on each other. A run that doesn't get the lease is
//!   skipped without counting, as in TS. A run renews the lease every [`LEASE_RENEW`] while it
//!   runs, so a run longer than the TTL keeps it (TS renewed only before a run). A run that finds
//!   the lease taken by another owner while it runs logs it and counts as failed, so the alert sees
//!   it; the other owner can only have taken it after this engine failed to renew for the whole TTL.
//! - **Failures.** A job that returns [`JobError`] (or panics) counts as failed: `failures` and
//!   `consecutiveFailures` go up, `lastError` keeps the message, and `[jobs] <name> failed: …` goes to
//!   stderr. A success resets `consecutiveFailures`. There is no retry before the next interval, as in
//!   TS.
//! - **Shutdown.** [`Runner::stop`] stops scheduling at once (pending timers are dropped), tells
//!   running jobs through [`Stopping`] (the backup stops between steps and removes its partial copy),
//!   and waits up to the given time for them. When they all finished it releases the lease;
//!   otherwise the lease is left to expire, so no other process starts while this one may still
//!   write.
//! - **Metrics.** [`Runner::stats`] is what `/metrics` renders as `sousvide_job_runs_total`,
//!   `_failures_total`, `_consecutive_failures`, `_last_duration_seconds` and `_running`, labelled
//!   `job`, exactly as `runner.ts`'s collector does.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::future::Future;
use std::io::Write as _;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tokio::sync::watch;

use super::{JobError, JobReport};
use crate::db::{Database, DbError};

/// What a job's run returns.
pub type JobFuture = Pin<Box<dyn Future<Output = Result<JobReport, JobError>> + Send>>;

/// What a job's first-delay function returns.
pub type DelayFuture = Pin<Box<dyn Future<Output = Result<Duration, JobError>> + Send>>;

/// A counter series a job reported: its name, its sorted labels, its total.
pub type CounterTotal = (&'static str, Vec<(&'static str, String)>, u64);

type Labels = Vec<(&'static str, String)>;

type RunFn = Arc<dyn Fn() -> JobFuture + Send + Sync>;
type DelayFn = Arc<dyn Fn() -> DelayFuture + Send + Sync>;

/// The lease every engine job run takes first.
pub const LEASE_NAME: &str = "engine-jobs";

/// How long a lease holds without being renewed (`10 * 60_000` in `runner.ts`).
pub const LEASE_TTL: Duration = Duration::from_mins(10);

/// How often a run renews the lease while it runs: well inside [`LEASE_TTL`], so a renewal that
/// waits out a busy timeout or two still lands in time.
pub const LEASE_RENEW: Duration = Duration::from_mins(2);

/// How long [`Runner::stop`] waits for running jobs during a shutdown (`stopJobs`'s 10 s).
pub const STOP_WAIT: Duration = Duration::from_secs(10);

/// One background job.
pub struct Job {
	name: String,
	interval: Duration,
	jitter: Option<Duration>,
	first_delay: Option<DelayFn>,
	run: RunFn,
}

impl std::fmt::Debug for Job {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("Job")
			.field("name", &self.name)
			.field("interval", &self.interval)
			.field("jitter", &self.jitter)
			.finish_non_exhaustive()
	}
}

impl Job {
	/// A job that runs `run` every `interval`, give or take 10%.
	pub fn new<F, Fut>(name: impl Into<String>, interval: Duration, run: F) -> Self
	where
		F: Fn() -> Fut + Send + Sync + 'static,
		Fut: Future<Output = Result<JobReport, JobError>> + Send + 'static,
	{
		Self {
			name: name.into(),
			interval,
			jitter: None,
			first_delay: None,
			run: Arc::new(move || Box::pin(run())),
		}
	}

	/// `jitterMs`: how far each interval may move either way (default a tenth of the interval).
	#[must_use]
	pub fn jitter(mut self, jitter: Duration) -> Self {
		self.jitter = Some(jitter);
		self
	}

	/// `firstDelayMs`: the delay before the first run, computed when the runner starts.
	#[must_use]
	pub fn first_delay<F, Fut>(mut self, first_delay: F) -> Self
	where
		F: Fn() -> Fut + Send + Sync + 'static,
		Fut: Future<Output = Result<Duration, JobError>> + Send + 'static,
	{
		self.first_delay = Some(Arc::new(move || Box::pin(first_delay())));
		self
	}

	/// The job's name, as its feature (`jobs:<name>`) and its `job` label name it.
	#[must_use]
	pub fn name(&self) -> &str {
		&self.name
	}

	/// The interval plus a uniform random offset within the jitter, never below zero.
	fn next_delay(&self) -> Duration {
		let jitter = self.jitter.unwrap_or(self.interval / 10).as_secs_f64();
		let offset = (random_unit() * 2.0 - 1.0) * jitter;

		Duration::from_secs_f64((self.interval.as_secs_f64() + offset).max(0.0))
	}
}

/// A uniform random number in [0, 1), as `Math.random()`.
fn random_unit() -> f64 {
	let mut bytes = [0_u8; 8];
	let _ = getrandom::fill(&mut bytes);
	// 53 random bits: every value is exact in an f64
	#[expect(
		clippy::cast_precision_loss,
		reason = "53 bits fit an f64's mantissa exactly"
	)]
	let unit = (u64::from_le_bytes(bytes) >> 11) as f64 / (1_u64 << 53) as f64;
	unit
}

/// A job's counters: `runner.ts`'s `JobStats`, which the bench trigger answers as JSON.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct JobStats {
	pub runs: u64,
	pub failures: u64,
	pub consecutive_failures: u64,
	pub running: bool,
	/// Unix milliseconds.
	pub last_started_at: Option<u64>,
	pub last_duration_ms: Option<u64>,
	pub last_error: Option<String>,
}

impl JobStats {
	/// The JSON `runJobNow` answers (`Response.json(stats)`), with the same keys.
	#[must_use]
	pub fn to_json(&self) -> serde_json::Value {
		serde_json::json!({
			"runs": self.runs,
			"failures": self.failures,
			"consecutiveFailures": self.consecutive_failures,
			"running": self.running,
			"lastStartedAt": self.last_started_at,
			"lastDurationMs": self.last_duration_ms,
			"lastError": self.last_error,
		})
	}
}

/// Tells running jobs the engine is shutting down. Cheap to clone; check it between steps of long
/// work and stop with [`JobError::Stopped`], leaving nothing half done.
#[derive(Debug, Clone)]
pub struct Stopping {
	receiver: watch::Receiver<bool>,
	/// For [`never`](Self::never): keeps the channel open, so `stopped()` waits forever.
	_sender: Option<Arc<watch::Sender<bool>>>,
}

impl Stopping {
	/// A signal that never fires, for running a job outside a runner (tests, tools).
	#[must_use]
	pub fn never() -> Self {
		let (sender, receiver) = watch::channel(false);

		Self {
			receiver,
			_sender: Some(Arc::new(sender)),
		}
	}

	/// Whether the shutdown started. Fine to call from blocking code.
	#[must_use]
	pub fn is_stopping(&self) -> bool {
		*self.receiver.borrow()
	}

	/// Waits until the shutdown starts.
	pub async fn stopped(&self) {
		let mut receiver = self.receiver.clone();
		let _ = receiver.wait_for(|stopping| *stopping).await;
	}
}

/// The lease a runner takes before each run.
#[derive(Debug, Clone)]
pub struct Lease {
	db: Database,
	owner: String,
}

impl Lease {
	/// The `engine-jobs` lease on `db`, held by a random owner (`crypto.randomUUID()` in TS).
	#[must_use]
	pub fn new(db: Database) -> Self {
		let mut bytes = [0_u8; 16];
		let _ = getrandom::fill(&mut bytes);
		let owner = bytes
			.iter()
			.fold(String::from("engine-"), |mut text, byte| {
				let _ = write!(text, "{byte:02x}");
				text
			});

		Self { db, owner }
	}

	/// `acquireLease`: takes or renews the lease when it lapsed or is already ours.
	///
	/// # Errors
	///
	/// When the statement fails (no `job_leases` table, a lock held past the busy timeout).
	pub async fn acquire(&self, now_ms: u64) -> Result<bool, DbError> {
		let owner = self.owner.clone();
		let expires = i64::try_from(now_ms)
			.unwrap_or(i64::MAX)
			.saturating_add(i64::try_from(LEASE_TTL.as_millis()).unwrap_or(i64::MAX));
		let now = i64::try_from(now_ms).unwrap_or(i64::MAX);

		self.db
			.write(move |connection| {
				let mut statement = connection.prepare_cached(
					"INSERT INTO job_leases (name, owner, expires_at) VALUES (?1, ?2, ?3)
					ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at
					WHERE job_leases.expires_at <= ?4 OR job_leases.owner = excluded.owner
					RETURNING owner",
				)?;
				let mut rows =
					statement.query(rusqlite::params![LEASE_NAME, owner, expires, now])?;
				Ok::<_, DbError>(rows.next()?.is_some())
			})
			.await
	}

	/// `releaseLease`.
	///
	/// # Errors
	///
	/// When the statement fails.
	pub async fn release(&self) -> Result<(), DbError> {
		let owner = self.owner.clone();

		self.db
			.write(move |connection| {
				connection.execute(
					"DELETE FROM job_leases WHERE name = ?1 AND owner = ?2",
					[LEASE_NAME, owner.as_str()],
				)?;
				Ok::<_, DbError>(())
			})
			.await
	}
}

struct Entry {
	job: Job,
	/// Held for the whole of a run: runs of one job never overlap.
	gate: tokio::sync::Mutex<()>,
	stats: Mutex<JobStats>,
}

struct Inner {
	jobs: Mutex<BTreeMap<String, Arc<Entry>>>,
	lease: Option<Lease>,
	/// [`LEASE_RENEW`]; shorter in tests.
	renew_every: Duration,
	stop: watch::Sender<bool>,
	/// Runs in progress (scheduled or triggered).
	active: watch::Sender<usize>,
	/// Counters the jobs reported, by series name, then sorted labels.
	counters: Mutex<BTreeMap<&'static str, BTreeMap<Labels, u64>>>,
	started: Mutex<bool>,
	stopped: tokio::sync::OnceCell<()>,
}

/// The engine's job runner. Clone it freely: clones share the jobs.
#[derive(Clone)]
pub struct Runner {
	inner: Arc<Inner>,
}

impl std::fmt::Debug for Runner {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("Runner")
			.field("jobs", &self.names())
			.finish_non_exhaustive()
	}
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
	mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One line on stdout (`invariant.log`).
fn info(line: &str) {
	let mut out = std::io::stdout().lock();
	let _ = writeln!(out, "{line}");
}

/// Counts a run in progress until dropped.
struct ActiveRun<'a>(&'a watch::Sender<usize>);

impl<'a> ActiveRun<'a> {
	fn new(active: &'a watch::Sender<usize>) -> Self {
		active.send_modify(|count| *count += 1);
		Self(active)
	}
}

impl Drop for ActiveRun<'_> {
	fn drop(&mut self) {
		self.0.send_modify(|count| *count = count.saturating_sub(1));
	}
}

impl Runner {
	/// A runner that takes `lease` before each run, or none (tests, a single process).
	#[must_use]
	pub fn new(lease: Option<Lease>) -> Self {
		Self::renewing(lease, LEASE_RENEW)
	}

	/// A runner that renews its lease every `renew_every` while a job runs.
	fn renewing(lease: Option<Lease>, renew_every: Duration) -> Self {
		Self {
			inner: Arc::new(Inner {
				jobs: Mutex::new(BTreeMap::new()),
				lease,
				renew_every,
				stop: watch::channel(false).0,
				active: watch::channel(0).0,
				counters: Mutex::new(BTreeMap::new()),
				started: Mutex::new(false),
				stopped: tokio::sync::OnceCell::new(),
			}),
		}
	}

	/// `registerJob`. A second job with the same name replaces the first, keeping its stats.
	pub fn register(&self, job: Job) {
		let mut jobs = lock(&self.inner.jobs);
		let stats = jobs
			.get(&job.name)
			.map_or_else(JobStats::default, |entry| lock(&entry.stats).clone());

		jobs.insert(
			job.name.clone(),
			Arc::new(Entry {
				job,
				gate: tokio::sync::Mutex::new(()),
				stats: Mutex::new(stats),
			}),
		);
	}

	/// The registered jobs' names, sorted.
	#[must_use]
	pub fn names(&self) -> Vec<String> {
		lock(&self.inner.jobs).keys().cloned().collect()
	}

	/// Whether a job of that name is registered.
	#[must_use]
	pub fn has(&self, name: &str) -> bool {
		lock(&self.inner.jobs).contains_key(name)
	}

	/// The signal running jobs watch for a shutdown.
	#[must_use]
	pub fn stopping(&self) -> Stopping {
		Stopping {
			receiver: self.inner.stop.subscribe(),
			_sender: None,
		}
	}

	fn is_stopped(&self) -> bool {
		*self.inner.stop.borrow()
	}

	/// `jobStats`: a copy of every job's stats, by name.
	#[must_use]
	pub fn stats(&self) -> BTreeMap<String, JobStats> {
		lock(&self.inner.jobs)
			.iter()
			.map(|(name, entry)| (name.clone(), lock(&entry.stats).clone()))
			.collect()
	}

	/// The counters jobs reported ([`JobReport::counters`]): series name, labels, total.
	#[must_use]
	pub fn counters(&self) -> Vec<CounterTotal> {
		lock(&self.inner.counters)
			.iter()
			.flat_map(|(name, series)| {
				series
					.iter()
					.map(|(labels, value)| (*name, labels.clone(), *value))
			})
			.collect()
	}

	/// `startJobs`: schedules every registered job. Calling it again does nothing, and neither does
	/// calling it after [`stop`](Self::stop).
	pub fn start(&self) {
		{
			let mut started = lock(&self.inner.started);

			if *started || self.is_stopped() {
				return;
			}

			*started = true;
		}

		let entries: Vec<Arc<Entry>> = lock(&self.inner.jobs).values().cloned().collect();

		for entry in entries {
			let runner = self.clone();
			tokio::spawn(async move { runner.schedule(entry).await });
		}
	}

	async fn schedule(&self, entry: Arc<Entry>) {
		let stopping = self.stopping();
		let mut first = true;

		loop {
			let mut delay = entry.job.next_delay();

			if first && let Some(first_delay) = &entry.job.first_delay {
				match first_delay().await {
					Ok(computed) => delay = computed,
					Err(error) => eprintln!(
						"[jobs] {}: failed to determine first delay: {error}",
						entry.job.name
					),
				}
			}

			first = false;

			tokio::select! {
				() = tokio::time::sleep(delay) => {}
				() = stopping.stopped() => return,
			}

			if self.is_stopped() {
				return;
			}

			self.run_entry(&entry).await;
		}
	}

	/// `runJobNow`: runs a job now, off its schedule (after a run of it in progress, if any), and
	/// gives its stats once it finished; `None` for an unknown job or once the runner stopped. The
	/// bench trigger (`POST /api/bench/jobs/<name>`) only.
	pub async fn run_now(&self, name: &str) -> Option<JobStats> {
		let entry = lock(&self.inner.jobs).get(name).cloned()?;

		if self.is_stopped() {
			return None;
		}

		// The runner's task, not the caller's: dropping this future doesn't cut the run loose from
		// its gate and from `stop`'s count while the job goes on
		let runner = self.clone();
		let run = Arc::clone(&entry);
		let _ = tokio::spawn(async move { runner.run_entry(&run).await }).await;
		Some(lock(&entry.stats).clone())
	}

	async fn run_entry(&self, entry: &Arc<Entry>) {
		let _active = ActiveRun::new(&self.inner.active);
		let _gate = entry.gate.lock().await;
		let name = &entry.job.name;

		// A run that waited for the gate while the shutdown started doesn't start any more
		if self.is_stopped() {
			return;
		}

		if let Some(lease) = &self.inner.lease {
			match lease.acquire(crate::unix_ms()).await {
				Ok(true) => {}
				Ok(false) => return,
				Err(error) => {
					Self::failed(entry, &error.to_string());
					return;
				}
			}
		}

		let started = Instant::now();

		{
			let mut stats = lock(&entry.stats);
			stats.running = true;
			stats.runs += 1;
			stats.last_started_at = Some(crate::unix_ms());
		}

		// Its own task, so a panic is a failed run rather than a dead scheduler
		let mut task = tokio::spawn((entry.job.run)());
		let mut lost = false;
		let outcome = match &self.inner.lease {
			None => task.await,
			Some(lease) => loop {
				tokio::select! {
					outcome = &mut task => break outcome,
					() = tokio::time::sleep(self.inner.renew_every) => {
						match lease.acquire(crate::unix_ms()).await {
							Ok(true) => {}
							Ok(false) => lost = true,
							// The next renewal tries again; the TTL leaves room for several
							Err(error) => eprintln!("[jobs] {name}: cannot renew the job lease: {error}"),
						}
					}
				}
			},
		};
		let elapsed = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);

		match outcome {
			_ if lost => Self::failed(
				entry,
				"another process took the job lease while this run held it; it may have run the job too",
			),
			Ok(Ok(report)) => {
				{
					let mut stats = lock(&entry.stats);
					stats.consecutive_failures = 0;
					stats.last_error = None;
				}

				self.count(&report);

				if report.count > 0 {
					let mut line = format!("[jobs] {name}: ms={elapsed} count={}", report.count);

					for (key, value) in &report.details {
						let _ = write!(line, " {key}={value}");
					}

					info(&line);
				}
			}
			Ok(Err(error)) => Self::failed(entry, &error.to_string()),
			Err(error) => Self::failed(entry, &format!("the job panicked: {error}")),
		}

		let mut stats = lock(&entry.stats);
		stats.last_duration_ms = Some(elapsed);
		stats.running = false;
	}

	fn failed(entry: &Entry, message: &str) {
		let mut stats = lock(&entry.stats);
		stats.failures += 1;
		stats.consecutive_failures += 1;
		stats.last_error = Some(message.to_owned());
		drop(stats);

		eprintln!("[jobs] {} failed: {message}", entry.job.name);
	}

	fn count(&self, report: &JobReport) {
		if report.counters.is_empty() {
			return;
		}

		let mut counters = lock(&self.inner.counters);

		for add in &report.counters {
			let mut labels = add.labels.clone();
			labels.sort();
			*counters
				.entry(add.name)
				.or_default()
				.entry(labels)
				.or_default() += add.value;
		}
	}

	/// `stopJobs`: stops scheduling now and waits up to `wait` for running jobs. Releases the lease
	/// when they all finished. Later calls wait for the first one.
	pub async fn stop(&self, wait: Duration) {
		self.inner.stop.send_replace(true);

		self.inner
			.stopped
			.get_or_init(|| async {
				let mut active = self.inner.active.subscribe();
				let finished = tokio::time::timeout(wait, active.wait_for(|count| *count == 0))
					.await
					.is_ok();

				if !finished {
					eprintln!(
						"[jobs] stopped with jobs still running; leaving the lease to expire"
					);
					return;
				}

				if let Some(lease) = &self.inner.lease
					&& let Err(error) = lease.release().await
				{
					eprintln!("[jobs] cannot release the job lease: {error}");
				}
			})
			.await;
	}
}

#[cfg(test)]
mod tests;
