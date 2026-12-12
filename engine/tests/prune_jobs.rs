//! The engine's `cache-prune` and `feed-events-prune` against the app's: one seeded database, copied
//! twice; the app's own jobs (`tests/fixtures/prune-ts.ts`, run by Bun) prune one copy and the
//! engine's the other, and every table must come out identical, as must the counts each reports.
//!
//! The seed covers each guard of the app's job: channels idle by `refreshedAt`, by `createdAt`, at
//! the cutoff, refreshed recently, subscribed, hidden, named by feedback or a feed event; videos in
//! playlists, rated (like, dislike, the "no action" 0 that goes with the video), named by feedback, hidden
//! or shown in the feed; expired and fresh details, comment lists and comments shared between lists;
//! more than one page of channels and a channel larger than one batch of videos; and feed events on
//! both sides of the 30-day cutoff.
//!
//! Needs `bun` (and `bun install` at the repository root); without it the test prints why and passes.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use rusqlite::types::Value;
use rusqlite::{Connection, params};
use sousvide_engine::db::Database;
use sousvide_engine::jobs::{cache_prune, feed_events_prune};

const NOW: i64 = 1_800_000_000_000;
const DAY: i64 = 86_400_000;

fn repo() -> PathBuf {
	Path::new(env!("CARGO_MANIFEST_DIR"))
		.parent()
		.unwrap_or_else(|| panic!("no repository root"))
		.to_path_buf()
}

fn ok<T, E: std::fmt::Display>(result: Result<T, E>) -> T {
	result.unwrap_or_else(|e| panic!("{e}"))
}

fn bun_available() -> bool {
	let found = Command::new("bun")
		.arg("--version")
		.stdout(Stdio::null())
		.stderr(Stdio::null())
		.status()
		.is_ok_and(|status| status.success())
		&& repo()
			.join("packages/app/node_modules/drizzle-orm")
			.exists();

	if !found {
		eprintln!(
			"skipped: needs `bun` on PATH and `bun install` at the repository root to run the app's jobs"
		);
	}

	found
}

struct TempDir(PathBuf);

impl TempDir {
	fn new(label: &str) -> Self {
		let mut random = [0_u8; 8];
		let _ = getrandom::fill(&mut random);
		let path = std::env::temp_dir().join(format!(
			"sousvide-jobs-{label}-{:016x}",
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

/// A small deterministic generator, so the seed is the same on every run.
struct Lcg(u64);

impl Lcg {
	fn below(&mut self, n: u64) -> u64 {
		self.0 = self
			.0
			.wrapping_mul(6_364_136_223_846_793_005)
			.wrapping_add(1_442_695_040_888_963_407);
		(self.0 >> 33) % n
	}

	fn one_in(&mut self, n: u64) -> bool {
		self.below(n) == 0
	}
}

struct Seed<'c> {
	tx: rusqlite::Transaction<'c>,
	rng: Lcg,
	orphans: u64,
	event: i64,
}

impl Seed<'_> {
	fn exec(&self, sql: &str, values: impl rusqlite::Params) {
		ok(ok(self.tx.prepare_cached(sql)).execute(values));
	}

	fn channel(&self, id: &str, refreshed: Option<i64>, created: i64) {
		self.exec(
			"INSERT INTO channels (id, title, refreshedAt, createdAt) VALUES (?1, ?1, ?2, ?3)",
			params![id, refreshed, created],
		);
	}

	fn event(&mut self, video: &str, channel: &str, shown: i64) {
		self.event += 1;
		let user = format!("u{}", self.rng.below(4));
		self.exec(
			"INSERT INTO feed_events (id, userId, videoId, channelId, source, position, shownAt, clickedAt) \
			 VALUES (?1, ?2, ?3, ?4, 'subscriptions', 0, ?5, NULL)",
			params![self.event, user, video, channel, shown],
		);
	}

	/// Details, comment lists and comments for `video`, some expired.
	fn cached(&mut self, video: &str) {
		if self.rng.one_in(2) {
			let fetched = NOW - 7 * DAY
				+ [-1, 0, 1, -DAY, DAY][usize::try_from(self.rng.below(5)).unwrap_or(0)];
			self.exec(
				"INSERT INTO video_details (videoId, fetchedAt) VALUES (?1, ?2)",
				params![video, fetched],
			);
		}

		for list in ["top", "new"] {
			if !self.rng.one_in(3) {
				continue;
			}

			let fetched = NOW - 14 * DAY
				+ [-1, 0, 1, -DAY, DAY][usize::try_from(self.rng.below(5)).unwrap_or(0)];
			let size = self.rng.below(4).cast_signed();
			self.exec(
				"INSERT INTO comment_lists (videoId, list, size, fetchedAt) VALUES (?1, ?2, ?3, ?4)",
				params![video, list, size, fetched],
			);

			for position in 0..size {
				// Sometimes the comment the other list of this video already has
				let id = if list == "new" && position == 0 && self.rng.one_in(2) {
					format!("c{video}-top-0")
				} else {
					format!("c{video}-{list}-{position}")
				};
				self.comment(&id, video);
				self.exec(
					"INSERT INTO comment_list_items (videoId, list, position, commentId) VALUES (?1, ?2, ?3, ?4)",
					params![video, list, position, id],
				);
			}
		}

		// Comments no list names (a list that shrank)
		for _ in 0..self.rng.below(3) {
			self.orphans += 1;
			let id = format!("o{:06}", self.orphans);
			self.comment(&id, video);
		}
	}

	fn comment(&self, id: &str, video: &str) {
		self.exec(
			"INSERT OR IGNORE INTO comments (id, videoId, authorId, authorName, verified, authorIsChannelOwner, \
			 likeCount, hearted, isPinned, content, runs, publishedText, fetchedAt) \
			 VALUES (?1, ?2, 'a', 'A', 0, 0, '0', 0, 0, 'hi', '[]', 'now', ?3)",
			params![id, video, NOW],
		);
	}

	/// A video of `channel` with a random set of references.
	fn video(&mut self, id: &str, channel: &str) {
		self.exec(
			"INSERT INTO videos (id, channelId, title) VALUES (?1, ?2, ?1)",
			params![id, channel],
		);
		let user = format!("u{}", self.rng.below(4));

		if self.rng.one_in(9) {
			self.exec(
				"INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES (?1, ?2, ?2, 0)",
				params![format!("HL{user}"), id],
			);
		}

		if self.rng.one_in(13) {
			// The liked playlist's trigger rates it 1
			self.exec(
				"INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ('LLu0', ?1, ?1, 0)",
				[id],
			);
		} else if let Some(value) = [Some(0), Some(-1), Some(1), None, None, None, None]
			[usize::try_from(self.rng.below(7)).unwrap_or(0)]
		{
			self.exec(
				"INSERT INTO video_ratings (userId, videoId, value, ratedAt) VALUES (?1, ?2, ?3, 0)",
				params![user, id, value],
			);
		}

		if self.rng.one_in(23) {
			self.exec(
				"INSERT INTO feed_feedback (userId, kind, targetId, createdAt) VALUES (?1, 'not_interested', ?2, 0)",
				params![user, id],
			);
		}

		if self.rng.one_in(29) {
			self.exec(
				"INSERT INTO hidden_videos (userId, videoId, createdAt) VALUES (?1, ?2, 0)",
				params![user, id],
			);
		}

		if self.rng.one_in(31) {
			let shown = NOW - self.rng.below(60).cast_signed() * DAY;
			self.event(id, "UCelsewhere", shown);
		}

		self.cached(id);
	}
}

fn seed(database: &Path) {
	let mut connection = ok(Connection::open(database));
	ok(connection.execute_batch("PRAGMA foreign_keys = ON;"));
	let tx = ok(connection.transaction());
	let mut seed = Seed {
		tx,
		rng: Lcg(42),
		orphans: 0,
		event: 0,
	};

	for user in 0..4 {
		seed.exec(
			"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES (?1, ?1, 'x', 0, 0)",
			[format!("u{user}")],
		);
		seed.exec(
			"INSERT INTO playlists (id, userId, kind, title, createdAt, updatedAt) VALUES (?1, ?2, 'history', 'History', 0, 0)",
			params![format!("HLu{user}"), format!("u{user}")],
		);
	}
	seed.exec(
		"INSERT INTO playlists (id, userId, kind, title, createdAt, updatedAt) VALUES ('LLu0', 'u0', 'liked', 'Liked', 0, 0)",
		[],
	);

	// Videos without a channel: only their cached rows are ever pruned
	for n in 0..1_500 {
		let id = format!("s{n:05}");
		seed.exec("INSERT INTO videos (id, title) VALUES (?1, ?1)", [&id]);
		seed.cached(&id);
	}

	let idle = NOW - 30 * DAY;

	// 260 channels: three pages of 100
	for n in 0..260_i64 {
		let id = format!("UCi{n:04}");
		let (refreshed, created) = match n % 5 {
			0 => (None, idle - 1),
			1 => (Some(idle - DAY), idle - 2 * DAY),
			// Exactly at the cutoff is not idle
			2 => (Some(idle), idle - DAY),
			3 => (Some(NOW - DAY), idle - DAY),
			_ => (Some(idle - 1), NOW),
		};
		seed.channel(&id, refreshed, created);

		if n % 11 == 0 {
			seed.exec(
				"INSERT INTO subscriptions (userId, channelId, createdAt) VALUES ('u1', ?1, 0)",
				[&id],
			);
		}

		if n % 13 == 0 {
			seed.exec(
				"INSERT INTO hidden_channels (userId, channelId, createdAt) VALUES ('u2', ?1, 0)",
				[&id],
			);
		}

		if n % 17 == 0 {
			seed.exec(
				"INSERT INTO feed_feedback (userId, kind, targetId, createdAt) VALUES ('u3', 'not_interested_channel', ?1, 0)",
				[&id],
			);
		}

		if n % 19 == 0 {
			// Old: feed-events-prune deletes it, but only after cache-prune kept the channel for it
			seed.event("unknown", &id, NOW - 45 * DAY);
		}

		for v in 0..n % 7 {
			seed.video(&format!("{id}v{v}"), &id);
		}
	}

	// A channel larger than one batch of videos
	seed.channel("UCbig", None, idle - DAY);
	for v in 0..1_300 {
		seed.video(&format!("big{v:05}"), "UCbig");
	}

	// Feed events on both sides of the 30-day cutoff, the cutoff itself included
	for n in 0..2_500_i64 {
		let shown = NOW - 60 * DAY + n * (DAY / 40) + n % 3 - 1;
		seed.event(&format!("fe{n}"), "UCfeed", shown);
	}
	seed.event("edge", "UCfeed", NOW - 30 * DAY);

	ok(seed.tx.commit());
}

/// Every table's rows, sorted, as text.
fn dump(database: &Path) -> Vec<(String, Vec<String>)> {
	let connection = ok(Connection::open(database));
	let mut tables =
		ok(connection.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"));
	let names: Vec<String> = ok(tables
		.query_map([], |row| row.get(0))
		.and_then(Iterator::collect));

	names
		.into_iter()
		.map(|name| {
			let mut statement = ok(connection.prepare(&format!("SELECT * FROM \"{name}\"")));
			let columns = statement.column_count();
			let mut rows: Vec<String> = ok(statement
				.query_map([], |row| {
					(0..columns)
						.map(|index| row.get::<_, Value>(index).map(|value| format!("{value:?}")))
						.collect::<Result<Vec<_>, _>>()
						.map(|values| values.join("|"))
				})
				.and_then(Iterator::collect));
			rows.sort();
			(name, rows)
		})
		.collect()
}

fn count(database: &Path, sql: &str) -> i64 {
	ok(ok(Connection::open(database)).query_row(sql, [], |row| row.get(0)))
}

#[tokio::test(flavor = "multi_thread")]
async fn the_engines_jobs_delete_exactly_what_the_apps_delete() {
	if !bun_available() {
		return;
	}

	let dir = TempDir::new("parity");
	let (base, ts, rust) = (
		dir.0.join("base.db"),
		dir.0.join("ts.db"),
		dir.0.join("rust.db"),
	);
	let migrator = Database::new(&base);
	ok(migrator
		.migrate(repo().join("packages/app/src/db/migrations"))
		.await);
	ok(migrator.close(true).await);
	seed(&base);
	ok(ok(Connection::open(&base)).execute_batch("PRAGMA wal_checkpoint(TRUNCATE);"));
	ok(std::fs::copy(&base, &ts));
	ok(std::fs::copy(&base, &rust));

	// The app's jobs
	let output = ok(Command::new("bun")
		.arg(repo().join("engine/tests/fixtures/prune-ts.ts"))
		.arg(NOW.to_string())
		.current_dir(repo())
		.env("SOUSVIDE_DATABASE_PATH", &ts)
		.env("SOUSVIDE_ENGINE_OWNS", "migrations")
		.env_remove("NODE_ENV")
		.output());
	let stdout = String::from_utf8_lossy(&output.stdout);
	assert!(
		output.status.success(),
		"the app's jobs failed: {stdout}{}",
		String::from_utf8_lossy(&output.stderr)
	);
	let line = stdout.lines().last().unwrap_or_default();
	let app: serde_json::Value = ok(serde_json::from_str(line));

	// The engine's
	let database = Database::new(&rust);
	let now = NOW.cast_unsigned();
	let cache = ok(cache_prune::run(&database, now).await);
	let feed = ok(feed_events_prune::run(&database, now).await);
	ok(database.close(true).await);

	for key in [
		"count",
		"videoDetails",
		"commentLists",
		"comments",
		"videos",
		"channels",
	] {
		assert_eq!(cache.stats[key], app["cache"][key], "cache-prune {key}");
	}
	assert_eq!(feed.stats["count"], app["feedEvents"], "feed-events-prune");

	// The seed exercised every kind of deletion
	for key in [
		"videoDetails",
		"commentLists",
		"comments",
		"videos",
		"channels",
	] {
		assert!(
			cache.stats[key].as_u64() > Some(10),
			"{key}: {}",
			cache.stats[key]
		);
	}
	assert!(feed.stats["count"].as_u64() > Some(1_000));

	let (ts_rows, rust_rows) = (dump(&ts), dump(&rust));
	assert_eq!(
		ts_rows.iter().map(|(name, _)| name).collect::<Vec<_>>(),
		rust_rows.iter().map(|(name, _)| name).collect::<Vec<_>>()
	);

	for ((name, app_rows), (_, engine_rows)) in ts_rows.iter().zip(&rust_rows) {
		assert!(
			app_rows == engine_rows,
			"{name}: the app left {} rows, the engine {}",
			app_rows.len(),
			engine_rows.len()
		);
	}

	assert_eq!(
		count(&rust, "SELECT count(*) FROM pragma_foreign_key_check"),
		0
	);
	eprintln!(
		"parity: cache-prune {} / feed-events-prune {} (engine's longest write lock {} ms over {} transactions)",
		app["cache"],
		app["feedEvents"],
		cache.stats["longestWriteMs"],
		cache.stats["writeTransactions"]
	);
}
