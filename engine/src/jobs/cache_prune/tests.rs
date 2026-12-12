use std::path::PathBuf;

use std::fmt::Write as _;

use rusqlite::types::FromSql;

use super::*;
use crate::images::test_support::TempDir;

pub(crate) fn ok<T, E: std::fmt::Display>(result: Result<T, E>) -> T {
	result.unwrap_or_else(|e| panic!("{e}"))
}

/// A migrated copy of the app's schema, with a second connection to seed and inspect it.
pub(crate) struct TestDb {
	_dir: TempDir,
	pub database: Database,
	seed: Connection,
}

impl TestDb {
	pub(crate) async fn new(label: &str) -> Self {
		let dir = TempDir::new(label);
		let path = dir.0.join("app.db");
		let database = Database::new(&path);
		let migrations =
			PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../packages/app/src/db/migrations");
		ok(database.migrate(migrations).await);
		let seed = ok(Connection::open(&path));
		ok(seed.execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;"));

		Self {
			_dir: dir,
			database,
			seed,
		}
	}

	pub(crate) fn exec(&self, sql: &str) {
		ok(self.seed.execute_batch(sql));
	}

	pub(crate) fn column<T: FromSql>(&self, sql: &str) -> Vec<T> {
		let mut statement = ok(self.seed.prepare(sql));
		ok(statement
			.query_map([], |row| row.get(0))
			.and_then(Iterator::collect))
	}
}

fn push(sql: &mut String, statement: std::fmt::Arguments<'_>) {
	ok(sql.write_fmt(statement));
}

const NOW: u64 = 1_800_000_000_000;

fn idle() -> i64 {
	sql_ms(NOW) - 40 * DAY_MS
}

fn recent() -> i64 {
	sql_ms(NOW) - DAY_MS
}

fn channel(db: &TestDb, id: &str, refreshed: Option<i64>, created: i64) {
	let refreshed = refreshed.map_or_else(|| "NULL".to_owned(), |at| at.to_string());
	db.exec(&format!(
		"INSERT INTO channels (id, title, refreshedAt, createdAt) VALUES ('{id}', '{id}', {refreshed}, {created})"
	));
}

fn video(db: &TestDb, id: &str, channel: &str) {
	db.exec(&format!(
		"INSERT INTO videos (id, channelId, title) VALUES ('{id}', '{channel}', '{id}')"
	));
}

fn users(db: &TestDb) {
	db.exec(
		"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES ('u1', 'one', 'x', 0, 0);
		 INSERT INTO playlists (id, userId, kind, title, createdAt, updatedAt) VALUES ('HLu1', 'u1', 'history', 'History', 0, 0);",
	);
}

/// One channel per guard of the app's `channelPrunable` and `videoPrunable`.
fn seed_guards(db: &TestDb) {
	users(db);
	let now = sql_ms(NOW);

	// An idle channel whose videos are each kept by one kind of reference, but two
	channel(db, "UCmixed", Some(idle()), idle());
	for id in [
		"free", "zero", "listed", "liked", "disliked", "feedback", "hidden", "shown",
	] {
		video(db, id, "UCmixed");
	}
	db.exec(&format!(
		"INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ('HLu1', 'listed', 'a', 0);
		 INSERT INTO video_ratings (userId, videoId, value, ratedAt) VALUES ('u1', 'zero', 0, 0), ('u1', 'liked', 1, 0), ('u1', 'disliked', -1, 0);
		 INSERT INTO feed_feedback (userId, kind, targetId, createdAt) VALUES ('u1', 'not_interested', 'feedback', 0);
		 INSERT INTO hidden_videos (userId, videoId, createdAt) VALUES ('u1', 'hidden', 0);
		 INSERT INTO feed_events (userId, videoId, channelId, source, position, shownAt) VALUES ('u1', 'shown', 'UCother', 'subscriptions', 0, {now});
		 INSERT INTO video_details (videoId, fetchedAt) VALUES ('free', {now}), ('zero', {now});
		 INSERT INTO comment_lists (videoId, list, size, fetchedAt) VALUES ('free', 'top', 1, {now});
		 INSERT INTO comments (id, videoId, authorId, authorName, verified, authorIsChannelOwner, likeCount, hearted, isPinned, content, runs, publishedText, fetchedAt)
		   VALUES ('c1', 'free', 'a', 'A', 0, 0, '0', 0, 0, 'hi', '[]', 'now', {now});
		 INSERT INTO comment_list_items (videoId, list, position, commentId) VALUES ('free', 'top', 0, 'c1');"
	));

	// An idle channel with nothing referenced: it goes with its videos
	channel(db, "UCgone", None, idle());
	video(db, "gone1", "UCgone");
	video(db, "gone2", "UCgone");
	// Idle but kept: subscribed, hidden, named by a feed event, refreshed recently
	channel(db, "UCsubscribed", Some(idle()), idle());
	video(db, "sub1", "UCsubscribed");
	db.exec(
		"INSERT INTO subscriptions (userId, channelId, createdAt) VALUES ('u1', 'UCsubscribed', 0)",
	);
	channel(db, "UChidden", Some(idle()), idle());
	video(db, "hid1", "UChidden");
	db.exec(
		"INSERT INTO hidden_channels (userId, channelId, createdAt) VALUES ('u1', 'UChidden', 0)",
	);
	channel(db, "UCshown", Some(idle()), idle());
	video(db, "shown1", "UCshown");
	db.exec(&format!(
		"INSERT INTO feed_events (userId, videoId, channelId, source, position, shownAt) VALUES ('u1', 'elsewhere', 'UCshown', 'subscriptions', 0, {now})"
	));
	channel(db, "UCfresh", Some(recent()), idle());
	video(db, "fresh1", "UCfresh");
	// Exactly at the cutoff is not older than it
	channel(db, "UCedge", None, now - CHANNEL_IDLE_MS);
	video(db, "edge1", "UCedge");
}

#[tokio::test(flavor = "multi_thread")]
async fn prunes_idle_channels_and_keeps_every_reference() {
	let db = TestDb::new("prune-guards").await;
	seed_guards(&db);

	let report = ok(run(&db.database, NOW).await);

	assert_eq!(
		db.column::<String>("SELECT id FROM videos ORDER BY id"),
		[
			"disliked", "edge1", "feedback", "fresh1", "hid1", "hidden", "liked", "listed",
			"shown", "shown1", "sub1"
		]
	);
	assert_eq!(
		db.column::<String>("SELECT id FROM channels ORDER BY id"),
		[
			"UCedge",
			"UCfresh",
			"UChidden",
			"UCmixed",
			"UCshown",
			"UCsubscribed"
		]
	);
	// The zero rating went with its video; the cascades took the details, list, items and comment
	assert_eq!(
		db.column::<String>("SELECT videoId FROM video_ratings ORDER BY videoId"),
		["disliked", "liked"]
	);
	assert_eq!(db.column::<i64>("SELECT count(*) FROM video_details"), [0]);
	assert_eq!(db.column::<i64>("SELECT count(*) FROM comments"), [0]);
	assert_eq!(
		db.column::<i64>("SELECT count(*) FROM comment_list_items"),
		[0]
	);

	assert_eq!(report.stats["videos"], 4);
	assert_eq!(report.stats["channels"], 1);
	assert_eq!(report.stats["count"], 5);
	assert_eq!(report.count, 0);
	assert_eq!(
		report
			.counters
			.iter()
			.map(|counter| (counter.labels[0].1.as_str(), counter.value))
			.collect::<Vec<_>>(),
		[
			("video_details", 0),
			("comment_lists", 0),
			("comments", 0),
			("videos", 4),
			("channels", 1)
		]
	);
	assert_eq!(
		ok(db
			.database
			.read(|c| Ok::<_, DbError>(c.query_row(
				"SELECT count(*) FROM pragma_foreign_key_check",
				[],
				|r| r.get::<_, i64>(0)
			)?))
			.await),
		0
	);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_reference_added_after_the_readers_check_keeps_the_video() {
	let db = TestDb::new("prune-recheck").await;
	users(&db);
	channel(&db, "UCidle", None, idle());
	video(&db, "a", "UCidle");
	video(&db, "b", "UCidle");
	let cutoff = sql_ms(NOW) - CHANNEL_IDLE_MS;

	// The reader picked both; then a request put one in history before the write batch ran
	let candidates = ok(db
		.database
		.read(move |c| prunable_videos(c, &["a".to_owned(), "b".to_owned()], "UCidle", cutoff))
		.await);
	assert_eq!(candidates, ["a", "b"]);
	db.exec(
		"INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ('HLu1', 'b', 'a', 0)",
	);

	let mut locks = WriteLocks::default();
	let (deleted, _) = ok(locks
		.run(&db.database, move |tx| {
			delete_videos(tx, &candidates, "UCidle", cutoff)
		})
		.await);

	assert_eq!(deleted, 1);
	assert_eq!(db.column::<String>("SELECT id FROM videos"), ["b"]);
	assert_eq!(locks.transactions, 1);

	// And a subscription that arrived in between keeps the whole channel
	db.exec("INSERT INTO subscriptions (userId, channelId, createdAt) VALUES ('u1', 'UCidle', 0)");
	db.exec("DELETE FROM playlist_videos");
	let (deleted, _) = ok(locks
		.run(&db.database, move |tx| {
			delete_videos(tx, &["b".to_owned()], "UCidle", cutoff)
		})
		.await);
	assert_eq!(deleted, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_large_channel_goes_in_short_batches() {
	let db = TestDb::new("prune-batches").await;
	users(&db);
	channel(&db, "UCbig", None, idle());
	let mut sql = String::from("BEGIN;");
	for n in 0..1_200 {
		push(
			&mut sql,
			format_args!(
				"INSERT INTO videos (id, channelId, title) VALUES ('v{n:05}', 'UCbig', 't');"
			),
		);
	}
	// Two in history, spread out
	sql.push_str("INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ('HLu1', 'v00010', 'a', 0), ('HLu1', 'v01111', 'b', 0);COMMIT;");
	db.exec(&sql);

	let report = ok(run(&db.database, NOW).await);

	assert_eq!(report.stats["videos"], 1_198);
	assert_eq!(report.stats["channels"], 0);
	assert_eq!(
		db.column::<String>("SELECT id FROM videos ORDER BY id"),
		["v00010", "v01111"]
	);
	// The first batch is 2 videos, so a 1,198-video channel takes several transactions
	assert!(report.stats["writeTransactions"].as_u64() > Some(2));
	assert!(report.stats["longestWriteMs"].as_f64().is_some());
}

#[tokio::test(flavor = "multi_thread")]
async fn expired_details_lists_and_unreferenced_comments_go_in_batches() {
	let db = TestDb::new("prune-cache-rows").await;
	let now = sql_ms(NOW);
	let details_cutoff = now - DETAILS_TTL_MS;
	let lists_cutoff = now - COMMENT_LISTS_TTL_MS;
	let mut sql = String::from("BEGIN;");

	for n in 0..1_100 {
		// Stub videos (no channel) are never pruned themselves
		push(
			&mut sql,
			format_args!("INSERT INTO videos (id, title) VALUES ('s{n:05}', 't');"),
		);
		// Two thirds expired, the rest at or after the cutoff
		let fetched = match n % 3 {
			0 => details_cutoff,
			1 => details_cutoff - 1,
			_ => details_cutoff - 1_000,
		};
		push(
			&mut sql,
			format_args!(
				"INSERT INTO video_details (videoId, fetchedAt) VALUES ('s{n:05}', {fetched});"
			),
		);
		let fetched = if n % 2 == 0 {
			lists_cutoff
		} else {
			lists_cutoff - 1
		};
		push(&mut sql, format_args!(
			"INSERT INTO comment_lists (videoId, list, size, fetchedAt) VALUES ('s{n:05}', 'top', 1, {fetched});
			 INSERT INTO comments (id, videoId, authorId, authorName, verified, authorIsChannelOwner, likeCount, hearted, isPinned, content, runs, publishedText, fetchedAt)
			   VALUES ('c{n:05}', 's{n:05}', 'a', 'A', 0, 0, '0', 0, 0, 'hi', '[]', 'now', {now}),
			          ('o{n:05}', 's{n:05}', 'a', 'A', 0, 0, '0', 0, 0, 'hi', '[]', 'now', {now});
			 INSERT INTO comment_list_items (videoId, list, position, commentId) VALUES ('s{n:05}', 'top', 0, 'c{n:05}');"
		));
	}
	sql.push_str("COMMIT;");
	db.exec(&sql);

	let report = ok(run(&db.database, NOW).await);

	assert_eq!(report.stats["videoDetails"], 733);
	assert_eq!(report.stats["commentLists"], 550);
	// The 1,100 never-listed comments and the 550 whose list expired
	assert_eq!(report.stats["comments"], 1_650);
	assert_eq!(
		db.column::<i64>("SELECT count(*) FROM video_details"),
		[367]
	);
	assert_eq!(db.column::<i64>("SELECT count(*) FROM comments"), [550]);
	assert_eq!(db.column::<i64>("SELECT count(*) FROM videos"), [1_100]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_writer_waiting_for_the_lock_gets_it_between_batches() {
	let db = TestDb::new("prune-fair").await;
	users(&db);
	channel(&db, "UCbig", None, idle());
	let mut sql = String::from("BEGIN;");
	// A long history, so each video's foreign-key check of playlist_videos costs something
	for n in 0..3_000 {
		push(
			&mut sql,
			format_args!(
				"INSERT INTO videos (id, title) VALUES ('h{n:05}', 't');
				 INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ('HLu1', 'h{n:05}', 'r{n:05}', 0);"
			),
		);
	}
	for n in 0..300 {
		push(
			&mut sql,
			format_args!(
				"INSERT INTO videos (id, channelId, title) VALUES ('v{n:05}', 'UCbig', 't');"
			),
		);
	}
	sql.push_str("COMMIT;");
	db.exec(&sql);

	// Bun, saving a position every 2 ms on its own connection
	let path = db.database.path().to_path_buf();
	let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
	let writer = {
		let stop = Arc::clone(&stop);

		std::thread::spawn(move || {
			let connection = ok(Connection::open(&path));
			ok(connection.busy_timeout(Duration::from_secs(5)));
			let mut longest = Duration::ZERO;

			while !stop.load(std::sync::atomic::Ordering::Relaxed) {
				let start = Instant::now();
				ok(connection.execute(
					"UPDATE playlist_videos SET progress = coalesce(progress, 0) + 1 WHERE playlistId = 'HLu1' AND videoId = 'h00001'",
					[],
				));
				longest = longest.max(start.elapsed());
				std::thread::sleep(Duration::from_millis(2));
			}

			longest
		})
	};

	let report = ok(run(&db.database, NOW).await);
	stop.store(true, std::sync::atomic::Ordering::Relaxed);
	let waited = writer.join().unwrap_or(Duration::MAX);
	let held =
		Duration::from_secs_f64(report.stats["longestWriteMs"].as_f64().unwrap_or(0.0) / 1000.0);

	assert_eq!(report.stats["videos"], 300);
	// It waits out at most about one hold and one of its own sleeps, never the run
	assert!(
		waited < held * 3 + Duration::from_millis(50),
		"the writer waited {waited:?}; the job held the lock for up to {held:?} over {} transactions in {} ms",
		report.stats["writeTransactions"],
		report.stats["writeMs"]
	);
}

#[test]
fn batch_sizes_aim_at_the_budget() {
	let ms = Duration::from_millis;

	// 2 ms of checks and 1 ms a video: 18 more fit in 20 ms
	assert_eq!(next_batch_size(32, 10, ms(2), ms(12)), 18);
	// Nothing deleted says nothing about a video's cost
	assert_eq!(next_batch_size(32, 0, ms(2), ms(2)), 32);
	// Cheap videos: up to the app's chunk size
	assert_eq!(
		next_batch_size(32, 32, ms(1), ms(1) + Duration::from_micros(32)),
		MAX_VIDEO_BATCH
	);
	// A check that alone takes 30 ms: as many videos again as the check costs
	assert_eq!(next_batch_size(32, 10, ms(30), ms(40)), 30);
	// Expensive videos: never below one
	assert_eq!(next_batch_size(32, 1, ms(1), ms(100)), 1);
}

#[test]
fn ids_become_one_json_binding() {
	assert_eq!(
		json_array(&["a".to_owned(), "b\"".to_owned()]),
		r#"["a","b\""]"#
	);
	assert_eq!(json_array(&[1_i64, 2]), "[1,2]");
	assert_eq!(json_array::<i64>(&[]), "[]");
}
