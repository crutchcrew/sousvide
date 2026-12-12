use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use tokio::time::Instant as TokioInstant;

use super::*;
use crate::jobs::CounterAdd;

fn ok<T, E: std::fmt::Display>(result: Result<T, E>) -> T {
	result.unwrap_or_else(|e| panic!("{e}"))
}

/// Lets spawned tasks run until they all wait on a timer or a lock.
async fn settle() {
	for _ in 0..50 {
		tokio::task::yield_now().await;
	}
}

#[tokio::test(start_paused = true)]
async fn the_first_delay_is_used_once_then_the_interval() {
	let runner = Runner::new(None);
	let started = TokioInstant::now();
	let times = Arc::new(Mutex::new(Vec::new()));
	let recorded = Arc::clone(&times);

	runner.register(
		Job::new("runner-test", Duration::from_secs(10), move || {
			let recorded = Arc::clone(&recorded);
			async move {
				lock(&recorded).push(started.elapsed());
				Ok(JobReport::default())
			}
		})
		.jitter(Duration::ZERO)
		.first_delay(|| async { Ok(Duration::from_millis(5)) }),
	);
	runner.start();

	tokio::time::sleep(Duration::from_millis(25_100)).await;
	settle().await;

	assert_eq!(
		*lock(&times),
		vec![
			Duration::from_millis(5),
			Duration::from_millis(10_005),
			Duration::from_millis(20_005)
		]
	);
	runner.stop(STOP_WAIT).await;
}

#[tokio::test(start_paused = true)]
async fn the_next_interval_starts_when_a_run_ends() {
	let runner = Runner::new(None);
	let started = TokioInstant::now();
	let times = Arc::new(Mutex::new(Vec::new()));
	let recorded = Arc::clone(&times);

	runner.register(
		Job::new("slow", Duration::from_secs(10), move || {
			let recorded = Arc::clone(&recorded);
			async move {
				lock(&recorded).push(started.elapsed());
				tokio::time::sleep(Duration::from_secs(3)).await;
				Ok(JobReport::default())
			}
		})
		.jitter(Duration::ZERO),
	);
	runner.start();

	tokio::time::sleep(Duration::from_secs(30)).await;
	settle().await;

	assert_eq!(
		*lock(&times),
		vec![Duration::from_secs(10), Duration::from_secs(23)]
	);
	runner.stop(STOP_WAIT).await;
}

#[tokio::test(start_paused = true)]
async fn a_failed_first_delay_falls_back_to_the_interval() {
	let runner = Runner::new(None);
	let started = TokioInstant::now();
	let times = Arc::new(Mutex::new(Vec::new()));
	let recorded = Arc::clone(&times);

	runner.register(
		Job::new("delay-fails", Duration::from_secs(10), move || {
			let recorded = Arc::clone(&recorded);
			async move {
				lock(&recorded).push(started.elapsed());
				Ok(JobReport::default())
			}
		})
		.jitter(Duration::ZERO)
		.first_delay(|| async { Err(JobError::Failed("no directory".to_owned())) }),
	);
	runner.start();

	tokio::time::sleep(Duration::from_millis(10_500)).await;
	settle().await;

	assert_eq!(*lock(&times), vec![Duration::from_secs(10)]);
	runner.stop(STOP_WAIT).await;
}

#[test]
fn jitter_stays_within_its_bounds() {
	let job = Job::new("jittered", Duration::from_secs(100), || async {
		Ok(JobReport::default())
	});

	for _ in 0..1000 {
		let delay = job.next_delay();
		assert!(
			delay >= Duration::from_secs(90) && delay <= Duration::from_secs(110),
			"{delay:?}"
		);
	}

	let job = job.jitter(Duration::from_secs(500));

	for _ in 0..1000 {
		assert!(job.next_delay() <= Duration::from_secs(600));
	}
}

#[tokio::test]
async fn runs_of_one_job_never_overlap() {
	let runner = Runner::new(None);
	let inside = Arc::new(AtomicUsize::new(0));
	let most = Arc::new(AtomicUsize::new(0));
	let (inside_job, most_job) = (Arc::clone(&inside), Arc::clone(&most));

	runner.register(Job::new(
		"exclusive",
		Duration::from_secs(3600),
		move || {
			let (inside, most) = (Arc::clone(&inside_job), Arc::clone(&most_job));
			async move {
				let now = inside.fetch_add(1, Ordering::SeqCst) + 1;
				most.fetch_max(now, Ordering::SeqCst);
				tokio::time::sleep(Duration::from_millis(20)).await;
				inside.fetch_sub(1, Ordering::SeqCst);
				Ok(JobReport::default())
			}
		},
	));

	let runs: Vec<_> = (0..4)
		.map(|_| {
			let runner = runner.clone();
			tokio::spawn(async move { runner.run_now("exclusive").await })
		})
		.collect();

	for run in runs {
		assert!(ok(run.await).is_some());
	}

	assert_eq!(most.load(Ordering::SeqCst), 1);
	assert_eq!(runner.stats()["exclusive"].runs, 4);
}

#[tokio::test]
async fn failures_are_counted_and_a_success_resets_the_streak() {
	let runner = Runner::new(None);
	let calls = Arc::new(AtomicUsize::new(0));
	let counted = Arc::clone(&calls);

	runner.register(Job::new("flaky", Duration::from_secs(3600), move || {
		let call = counted.fetch_add(1, Ordering::SeqCst);
		async move {
			match call {
				0 | 1 => Err(JobError::Failed(format!("backup {call} failed"))),
				2 => panic!("boom"),
				_ => Ok(JobReport::count(2)),
			}
		}
	}));

	for _ in 0..3 {
		assert!(runner.run_now("flaky").await.is_some());
	}

	let stats = runner.stats()["flaky"].clone();
	assert_eq!(stats.runs, 3);
	assert_eq!(stats.failures, 3);
	assert_eq!(stats.consecutive_failures, 3);
	assert!(!stats.running);
	assert!(
		stats
			.last_error
			.as_deref()
			.is_some_and(|error| error.contains("panicked")),
		"{stats:?}"
	);

	let stats = runner.run_now("flaky").await;
	let stats = stats.unwrap_or_else(|| panic!("no stats"));
	assert_eq!(stats.runs, 4);
	assert_eq!(stats.failures, 3);
	assert_eq!(stats.consecutive_failures, 0);
	assert_eq!(stats.last_error, None);
	assert!(stats.last_duration_ms.is_some() && stats.last_started_at.is_some());

	assert_eq!(
		stats.to_json(),
		serde_json::json!({
			"runs": 4,
			"failures": 3,
			"consecutiveFailures": 0,
			"running": false,
			"lastStartedAt": stats.last_started_at,
			"lastDurationMs": stats.last_duration_ms,
			"lastError": null,
		})
	);
}

#[tokio::test]
async fn unknown_jobs_and_a_stopped_runner_answer_none() {
	let runner = Runner::new(None);
	runner.register(Job::new("known", Duration::from_secs(60), || async {
		Ok(JobReport::default())
	}));

	assert!(runner.run_now("unknown").await.is_none());
	assert!(runner.run_now("known").await.is_some());

	runner.stop(STOP_WAIT).await;
	assert!(runner.run_now("known").await.is_none());
	assert_eq!(runner.stats()["known"].runs, 1);
}

#[tokio::test]
async fn stop_waits_for_a_running_job_and_tells_it() {
	let runner = Runner::new(None);
	let stopping = runner.stopping();
	let (sender, receiver) = tokio::sync::oneshot::channel::<()>();
	let receiver = Arc::new(tokio::sync::Mutex::new(Some(receiver)));
	let finished = Arc::new(AtomicUsize::new(0));
	let finished_job = Arc::clone(&finished);

	runner.register(Job::new("long", Duration::from_secs(3600), move || {
		let (receiver, finished, stopping) = (
			Arc::clone(&receiver),
			Arc::clone(&finished_job),
			stopping.clone(),
		);
		async move {
			if let Some(receiver) = receiver.lock().await.take() {
				let _ = receiver.await;
			}
			// Work that notices the shutdown, then finishes cleanly
			stopping.stopped().await;
			tokio::time::sleep(Duration::from_millis(50)).await;
			finished.fetch_add(1, Ordering::SeqCst);
			Err(JobError::Stopped)
		}
	}));

	let run = {
		let runner = runner.clone();
		tokio::spawn(async move { runner.run_now("long").await })
	};
	settle().await;
	let _ = sender.send(());

	let started = std::time::Instant::now();
	runner.stop(STOP_WAIT).await;

	assert_eq!(finished.load(Ordering::SeqCst), 1);
	assert!(started.elapsed() >= Duration::from_millis(50));
	let stats = ok(run.await).unwrap_or_else(|| panic!("no stats"));
	assert_eq!(stats.last_error.as_deref(), Some("stopped by shutdown"));
}

#[tokio::test(start_paused = true)]
async fn stop_gives_up_after_its_wait_and_drops_pending_timers() {
	let runner = Runner::new(None);
	let runs = Arc::new(AtomicUsize::new(0));
	let counted = Arc::clone(&runs);

	runner.register(
		Job::new("stuck", Duration::from_secs(1), move || {
			counted.fetch_add(1, Ordering::SeqCst);
			async {
				tokio::time::sleep(Duration::from_secs(3600)).await;
				Ok(JobReport::default())
			}
		})
		.jitter(Duration::ZERO),
	);
	runner.register(
		Job::new("idle", Duration::from_secs(5), || async {
			panic!("never scheduled after stop")
		})
		.jitter(Duration::ZERO),
	);
	runner.start();

	tokio::time::sleep(Duration::from_millis(1500)).await;
	settle().await;
	assert_eq!(runs.load(Ordering::SeqCst), 1);

	let before = TokioInstant::now();
	runner.stop(Duration::from_secs(10)).await;
	assert_eq!(before.elapsed(), Duration::from_secs(10));

	tokio::time::sleep(Duration::from_secs(60)).await;
	settle().await;
	assert_eq!(runner.stats()["idle"].runs, 0);
	assert!(runner.stats()["stuck"].running);
}

#[tokio::test]
async fn reported_counters_add_up() {
	let runner = Runner::new(None);
	runner.register(Job::new("prune", Duration::from_secs(60), || async {
		Ok(JobReport {
			count: 3,
			details: vec![],
			counters: vec![
				CounterAdd {
					name: "sousvide_cache_pruned_rows_total",
					labels: vec![("table", "videos".to_owned())],
					value: 3,
				},
				CounterAdd {
					name: "sousvide_cache_pruned_rows_total",
					labels: vec![("table", "channels".to_owned())],
					value: 0,
				},
			],
			..JobReport::default()
		})
	}));

	runner.run_now("prune").await;
	runner.run_now("prune").await;

	assert_eq!(
		runner.counters(),
		vec![
			(
				"sousvide_cache_pruned_rows_total",
				vec![("table", "channels".to_owned())],
				0
			),
			(
				"sousvide_cache_pruned_rows_total",
				vec![("table", "videos".to_owned())],
				6
			),
		]
	);
}

fn migrations() -> PathBuf {
	PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../packages/app/src/db/migrations")
}

struct TempDir(PathBuf);

impl TempDir {
	fn new() -> Self {
		let mut random = [0_u8; 8];
		let _ = getrandom::fill(&mut random);
		let path = std::env::temp_dir().join(format!(
			"sousvide-runner-{:016x}",
			u64::from_le_bytes(random)
		));
		ok(std::fs::create_dir_all(&path));
		Self(path)
	}
}

impl Drop for TempDir {
	fn drop(&mut self) {
		let _ = std::fs::remove_dir_all(&self.0);
	}
}

#[tokio::test]
async fn a_run_without_the_lease_is_skipped_and_stop_releases_it() {
	let dir = TempDir::new();
	let db = Database::new(dir.0.join("sousvide.db"));
	ok(db.migrate(migrations()).await);

	let first = Runner::new(Some(Lease::new(db.clone())));
	let second = Runner::new(Some(Lease::new(db.clone())));

	for runner in [&first, &second] {
		runner.register(Job::new("leased", Duration::from_secs(60), || async {
			Ok(JobReport::default())
		}));
	}

	assert_eq!(
		first.run_now("leased").await.map(|stats| stats.runs),
		Some(1)
	);
	// The first runner holds the lease: the second skips without counting a run or a failure
	let skipped = second
		.run_now("leased")
		.await
		.unwrap_or_else(|| panic!("no stats"));
	assert_eq!((skipped.runs, skipped.failures), (0, 0));

	// Bun's own `jobs` lease is a different row: it doesn't block the engine
	ok(db
		.write(|connection| {
			connection.execute(
				"INSERT INTO job_leases (name, owner, expires_at) VALUES ('jobs', 'bun', 9e15)",
				[],
			)?;
			Ok::<_, DbError>(())
		})
		.await);
	assert_eq!(
		first.run_now("leased").await.map(|stats| stats.runs),
		Some(2)
	);

	first.stop(STOP_WAIT).await;
	assert_eq!(
		second.run_now("leased").await.map(|stats| stats.runs),
		Some(1)
	);
	ok(db.close(false).await);
}

#[tokio::test]
async fn a_lease_error_counts_as_a_failure() {
	let dir = TempDir::new();
	// No migrations: there is no `job_leases` table
	let db = Database::new(dir.0.join("empty.db"));
	let runner = Runner::new(Some(Lease::new(db.clone())));
	runner.register(Job::new("leased", Duration::from_secs(60), || async {
		Ok(JobReport::default())
	}));

	let stats = runner
		.run_now("leased")
		.await
		.unwrap_or_else(|| panic!("no stats"));
	assert_eq!(
		(stats.runs, stats.failures, stats.consecutive_failures),
		(0, 1, 1)
	);
	assert!(
		stats
			.last_error
			.as_deref()
			.is_some_and(|error| error.contains("job_leases"))
	);
	ok(db.close(false).await);
}

/// Sets the `engine-jobs` row: `owner` (`None` keeps it) and `expires_at`.
async fn set_lease(db: &Database, owner: Option<&str>, expires_at: i64) {
	let owner = owner.map(str::to_owned);
	ok(db
		.write(move |connection| {
			connection.execute(
				"UPDATE job_leases SET owner = coalesce(?1, owner), expires_at = ?2 WHERE name = ?3",
				rusqlite::params![owner, expires_at, LEASE_NAME],
			)?;
			Ok::<_, DbError>(())
		})
		.await);
}

async fn lease_row(db: &Database) -> (String, i64) {
	ok(db
		.read(|connection| {
			Ok::<_, DbError>(connection.query_row(
				"SELECT owner, expires_at FROM job_leases WHERE name = ?1",
				[LEASE_NAME],
				|row| Ok((row.get(0)?, row.get(1)?)),
			)?)
		})
		.await)
}

#[tokio::test]
async fn a_long_run_renews_the_lease_while_it_runs() {
	let dir = TempDir::new();
	let db = Database::new(dir.0.join("sousvide.db"));
	ok(db.migrate(migrations()).await);
	let runner = Runner::renewing(Some(Lease::new(db.clone())), Duration::from_millis(20));
	let job_db = db.clone();

	runner.register(Job::new("long", Duration::from_secs(60), move || {
		let db = job_db.clone();
		async move {
			// As if the run had outlived the TTL: the lease looks lapsed
			set_lease(&db, None, 1).await;
			tokio::time::sleep(Duration::from_millis(150)).await;
			Ok(JobReport::default())
		}
	}));

	let stats = runner
		.run_now("long")
		.await
		.unwrap_or_else(|| panic!("no stats"));
	assert_eq!((stats.runs, stats.failures), (1, 0));
	let (_, expires_at) = lease_row(&db).await;
	assert!(
		expires_at > i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX),
		"the lease was not renewed: {expires_at}"
	);
	ok(db.close(false).await);
}

#[tokio::test]
async fn a_run_that_loses_the_lease_counts_as_failed() {
	let dir = TempDir::new();
	let db = Database::new(dir.0.join("sousvide.db"));
	ok(db.migrate(migrations()).await);
	let runner = Runner::renewing(Some(Lease::new(db.clone())), Duration::from_millis(20));
	let job_db = db.clone();

	runner.register(Job::new("long", Duration::from_secs(60), move || {
		let db = job_db.clone();
		async move {
			// Another engine took the lease
			set_lease(&db, Some("engine-other"), i64::MAX).await;
			tokio::time::sleep(Duration::from_millis(100)).await;
			Ok(JobReport::default())
		}
	}));

	let stats = runner
		.run_now("long")
		.await
		.unwrap_or_else(|| panic!("no stats"));
	assert_eq!((stats.runs, stats.failures), (1, 1));
	assert!(
		stats
			.last_error
			.as_deref()
			.is_some_and(|error| error.contains("took the job lease"))
	);
	assert_eq!(lease_row(&db).await.0, "engine-other");
	ok(db.close(false).await);
}

#[tokio::test]
async fn a_dropped_trigger_leaves_its_run_gated_and_counted() {
	let runner = Runner::new(None);
	let inside = Arc::new(AtomicUsize::new(0));
	let most = Arc::new(AtomicUsize::new(0));
	let finished = Arc::new(AtomicUsize::new(0));
	let (inside_job, most_job, finished_job) = (
		Arc::clone(&inside),
		Arc::clone(&most),
		Arc::clone(&finished),
	);

	runner.register(Job::new("slow", Duration::from_secs(3600), move || {
		let (inside, most, finished) = (
			Arc::clone(&inside_job),
			Arc::clone(&most_job),
			Arc::clone(&finished_job),
		);
		async move {
			let now = inside.fetch_add(1, Ordering::SeqCst) + 1;
			most.fetch_max(now, Ordering::SeqCst);
			tokio::time::sleep(Duration::from_millis(100)).await;
			inside.fetch_sub(1, Ordering::SeqCst);
			finished.fetch_add(1, Ordering::SeqCst);
			Ok(JobReport::default())
		}
	}));

	// The caller gives up while the run is in progress
	let cancelled = tokio::time::timeout(Duration::from_millis(20), runner.run_now("slow")).await;
	assert!(cancelled.is_err());

	// A second trigger waits for the first run instead of overlapping it
	assert!(runner.run_now("slow").await.is_some());
	assert_eq!(most.load(Ordering::SeqCst), 1);

	// And stop waits for every run
	let again = runner.clone();
	let pending = tokio::spawn(async move { again.run_now("slow").await });
	tokio::time::sleep(Duration::from_millis(20)).await;
	pending.abort();
	runner.stop(STOP_WAIT).await;
	assert_eq!(inside.load(Ordering::SeqCst), 0);
	assert_eq!(finished.load(Ordering::SeqCst), 3);
}
