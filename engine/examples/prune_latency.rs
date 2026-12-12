//! How much `cache-prune` gets in the way of the app's own database work, measured outside the
//! benchmark harness (whose job trigger, `POST /api/bench/jobs/<name>`, needs M2.b's runner on the
//! engine side).
//!
//! Each run copies the benchmark's seeded database (`bench/.data/template/sousvide.db`, made by
//! `bun bench/run.ts … --scenarios maintenance`), adds what the maintenance scenario adds (3 idle
//! channels × 100 unreferenced videos, audit 22) and starts a load standing in for Bun on
//! connections of its own: two readers loading a user's history page and one writer saving a
//! playback position every 2 ms. After a second it runs the job, waits another second and reports
//! the latency of each kind of operation before and while the job ran.
//!
//! - `engine` (default): the engine's port, on the engine's database layer.
//! - `ts`: the app's own job (`engine/tests/fixtures/prune-ts.ts`, run by Bun) as a separate
//!   process, so only its write-lock holds show here. In the app the job also runs on Bun's event
//!   loop and stalls every request while it runs; the benchmark's maintenance scenario measures that.
//!
//! ```sh
//! cd engine && cargo run --release --example prune_latency -- ../bench/.data/template/sousvide.db engine 3
//! ```

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use rusqlite::{Connection, params};
use sousvide_engine::db::Database;
use sousvide_engine::jobs::cache_prune;

const DAY_MS: i64 = 86_400_000;

fn ok<T, E: std::fmt::Display>(result: Result<T, E>) -> T {
	result.unwrap_or_else(|e| panic!("{e}"))
}

fn out(message: std::fmt::Arguments<'_>) {
	let _ = writeln!(std::io::stdout().lock(), "{message}");
}

/// A connection as the app's `db/index.ts` opens one.
fn app_connection(path: &Path) -> Connection {
	let connection = ok(Connection::open(path));
	ok(connection.execute_batch(
		"PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;",
	));
	connection
}

/// `bench/lib/database.ts`'s `addIdleChannels`.
fn add_idle_channels(path: &Path, tag: &str, channels: usize, videos: usize) {
	let mut connection = app_connection(path);
	let idle = i64::try_from(sousvide_engine::unix_ms()).unwrap_or(i64::MAX) - 40 * DAY_MS;
	let tx = ok(connection.transaction());

	for c in 0..channels {
		let id: String = format!("UCidle{tag}{c:04}{}", "x".repeat(24))
			.chars()
			.take(24)
			.collect();
		ok(tx.execute(
			"INSERT INTO channels (id, title, handle, hasStreams, refreshedAt, createdAt) VALUES (?1, ?2, ?3, 0, ?4, ?4)",
			params![id, format!("Idle channel {tag}/{c}"), format!("idle-{tag}-{c}"), idle],
		));

		for v in 0..videos {
			let video = format!("i{tag}{:06}", c * videos + v);
			let video = format!("{video:x<11}");
			let published = idle - i64::try_from(v).unwrap_or(0) * 60_000;
			ok(tx.execute(
				"INSERT INTO videos (id, channelId, title, duration, views, publishedAt, updatedAt) VALUES (?1, ?2, ?3, 600, 1000, ?4, ?5)",
				params![video, id, format!("Idle video {v}"), published, idle],
			));
		}
	}

	ok(tx.commit());
}

/// One operation: when it started (since the run's start) and how long it took.
type Sample = (Duration, Duration);

fn spawn_load(
	path: PathBuf,
	stop: Arc<AtomicBool>,
	t0: Instant,
	write: bool,
	seed: u64,
) -> JoinHandle<Vec<Sample>> {
	std::thread::spawn(move || {
		let connection = app_connection(&path);
		let mut entries = ok(connection.prepare(
			"SELECT playlistId, videoId FROM playlist_videos WHERE playlistId LIKE 'HL%' LIMIT 5000",
		));
		let entries: Vec<(String, String)> = ok(entries
			.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
			.and_then(Iterator::collect));
		let mut page = ok(connection.prepare(
			"SELECT v.id, v.title, v.duration, c.title, p.progress FROM playlist_videos p \
			 JOIN videos v ON v.id = p.videoId LEFT JOIN channels c ON c.id = v.channelId \
			 WHERE p.playlistId = ?1 ORDER BY p.rank DESC LIMIT 60",
		));
		let mut heartbeat = ok(connection.prepare(
			"UPDATE playlist_videos SET progress = ?3 WHERE playlistId = ?1 AND videoId = ?2",
		));
		let mut samples = Vec::new();
		let mut n = seed;

		while !stop.load(Ordering::Relaxed) {
			n = n.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
			let (playlist, video) = &entries[usize::try_from(n >> 33).unwrap_or(0) % entries.len()];
			let start = Instant::now();

			if write {
				ok(heartbeat.execute(params![
					playlist,
					video,
					i64::try_from(n % 600).unwrap_or(0)
				]));
			} else {
				let rows = ok(page.query_map([playlist], |row| row.get::<_, String>(0)));
				let _ = rows.count();
			}

			samples.push((start - t0, start.elapsed()));
			std::thread::sleep(Duration::from_millis(if write { 2 } else { 1 }));
		}

		samples
	})
}

fn percentile(sorted: &[f64], p: usize) -> f64 {
	if sorted.is_empty() {
		return f64::NAN;
	}

	sorted[(sorted.len() - 1) * p / 100]
}

/// p50 / p99 / max in ms of the samples that overlap `[from, to]`, and of the rest.
fn split(samples: &[Sample], from: Duration, to: Duration) -> (String, String) {
	let (mut during, mut outside) = (Vec::new(), Vec::new());

	for (start, took) in samples {
		let ms = took.as_secs_f64() * 1000.0;

		if *start < to && *start + *took > from {
			during.push(ms);
		} else {
			outside.push(ms);
		}
	}

	let show = |mut values: Vec<f64>| {
		values.sort_by(f64::total_cmp);
		format!(
			"{:.2} / {:.2} / {:.2} (n={})",
			percentile(&values, 50),
			percentile(&values, 99),
			values.last().copied().unwrap_or(f64::NAN),
			values.len()
		)
	};

	(show(during), show(outside))
}

fn main() {
	let args: Vec<String> = std::env::args().collect();
	let template = PathBuf::from(
		args.get(1)
			.map_or("../bench/.data/template/sousvide.db", String::as_str),
	);
	let stack = args.get(2).map_or("engine", String::as_str).to_owned();
	let runs: usize = args.get(3).and_then(|runs| runs.parse().ok()).unwrap_or(3);
	let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
	let runtime = ok(tokio::runtime::Builder::new_multi_thread()
		.enable_all()
		.build());

	out(format_args!(
		"| run | stack | job ms | longest write lock ms | write txs | writer during: p50 / p99 / max ms | writer outside | reader during | reader outside |"
	));
	out(format_args!(
		"| --- | --- | --: | --: | --: | --- | --- | --- | --- |"
	));

	for run in 1..=runs {
		let dir = std::env::temp_dir().join(format!(
			"sousvide-prune-latency-{}-{run}",
			std::process::id()
		));
		let _ = std::fs::remove_dir_all(&dir);
		ok(std::fs::create_dir_all(&dir));
		let path = dir.join("sousvide.db");
		ok(std::fs::copy(&template, &path));
		add_idle_channels(&path, &format!("r{run}"), 3, 100);

		let stop = Arc::new(AtomicBool::new(false));
		let t0 = Instant::now();
		let load: Vec<_> = (0..3)
			.map(|n| spawn_load(path.clone(), Arc::clone(&stop), t0, n == 0, 7 + n))
			.collect();
		std::thread::sleep(Duration::from_secs(1));

		let from = t0.elapsed();
		let (job_ms, longest, transactions) = if stack == "ts" {
			let output = ok(Command::new("bun")
				.arg(repo.join("engine/tests/fixtures/prune-ts.ts"))
				.arg(sousvide_engine::unix_ms().to_string())
				.current_dir(&repo)
				.env("SOUSVIDE_DATABASE_PATH", &path)
				.env("SOUSVIDE_ENGINE_OWNS", "migrations")
				.env_remove("NODE_ENV")
				.output());
			let stdout = String::from_utf8_lossy(&output.stdout);
			let line: serde_json::Value =
				ok(serde_json::from_str(stdout.lines().last().unwrap_or("{}")));
			(
				line["cacheMs"].as_f64().unwrap_or(f64::NAN),
				"–".to_owned(),
				"–".to_owned(),
			)
		} else {
			let database = Database::new(&path);
			let start = Instant::now();
			let report =
				ok(runtime.block_on(cache_prune::run(&database, sousvide_engine::unix_ms())));
			let ms = start.elapsed().as_secs_f64() * 1000.0;
			let _ = runtime.block_on(database.close(false));
			(
				ms,
				report.stats["longestWriteMs"].to_string(),
				report.stats["writeTransactions"].to_string(),
			)
		};
		let to = t0.elapsed();
		std::thread::sleep(Duration::from_secs(1));
		stop.store(true, Ordering::Relaxed);
		let mut samples: Vec<Vec<Sample>> = load
			.into_iter()
			.map(|thread| thread.join().unwrap_or_default())
			.collect();
		let writer = samples.remove(0);
		let readers: Vec<Sample> = samples.into_iter().flatten().collect();
		let (writer_during, writer_outside) = split(&writer, from, to);
		let (reader_during, reader_outside) = split(&readers, from, to);

		out(format_args!(
			"| {run} | {stack} | {job_ms:.1} | {longest} | {transactions} | {writer_during} | {writer_outside} | {reader_during} | {reader_outside} |"
		));
		let _ = std::fs::remove_dir_all(&dir);
	}
}
