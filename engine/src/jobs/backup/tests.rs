use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use super::*;
use crate::jobs::{Runner, STOP_WAIT};

fn ok<T, E: std::fmt::Display>(result: Result<T, E>) -> T {
	result.unwrap_or_else(|e| panic!("{e}"))
}

const HOUR_MS: i64 = 3_600_000;

/// 2026-09-26T14:30:00Z, the instant `backup.spec.ts` uses.
const NOW: i64 = 1_790_433_000_000;

fn ms(iso_day: &str, time: &str) -> i64 {
	parse_backup_date(&format!("sousvide-{iso_day}T{time}.db"))
		.unwrap_or_else(|| panic!("{iso_day}"))
}

fn name(ms: i64) -> String {
	backup_filename(u64::try_from(ms).unwrap_or(0))
}

struct TempDir(PathBuf);

impl TempDir {
	fn new() -> Self {
		let mut random = [0_u8; 8];
		let _ = getrandom::fill(&mut random);
		let path = std::env::temp_dir().join(format!(
			"sousvide-backup-{:016x}",
			u64::from_le_bytes(random)
		));
		ok(fs::create_dir_all(&path));
		Self(path)
	}
}

impl Drop for TempDir {
	fn drop(&mut self) {
		let _ = fs::remove_dir_all(&self.0);
	}
}

fn migrations() -> PathBuf {
	PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../packages/app/src/db/migrations")
}

/// A migrated database with a channel row, as `backup.spec.ts` builds.
fn source(dir: &Path) -> Database {
	let db = Database::new(dir.join("sousvide.db"));
	ok(db.write_blocking(|connection| {
		let migrations = crate::db::migrate::read_migrations(&migrations())?;
		crate::db::migrate::run(connection, &migrations, crate::unix_ms)?;
		connection.execute(
			"INSERT INTO channels (id, title, createdAt) VALUES ('UC_test_id', 'Test Channel', 0)",
			[],
		)?;
		Ok::<_, DbError>(())
	}));
	db
}

fn names(dir: &Path) -> Vec<String> {
	let mut names = ok(filenames(dir));
	names.sort();
	names
}

fn mode(path: &Path) -> u32 {
	ok(fs::metadata(path)).permissions().mode() & 0o777
}

#[test]
fn filenames_round_trip_in_utc() {
	assert_eq!(
		backup_filename(1_790_433_000_123),
		"sousvide-2026-09-26T14-30-00.db"
	);
	assert_eq!(
		parse_backup_date("sousvide-2026-09-26T14-30-00.db"),
		Some(NOW)
	);
	assert_eq!(backup_filename(0), "sousvide-1970-01-01T00-00-00.db");
	assert_eq!(
		backup_filename(951_782_400_000),
		"sousvide-2000-02-29T00-00-00.db"
	);

	for ms in [0, NOW, 951_782_400_000, 4_102_444_799_000] {
		assert_eq!(parse_backup_date(&name(ms)), Some(ms));
	}
}

#[test]
fn only_exact_generated_names_parse() {
	for rejected in [
		"not-a-backup.db",
		"sousvide.db",
		// An operator's copies (audit 06)
		"manual-sousvide-2025-09-01T00-00-00.db",
		"sousvide-2025-09-01T00-00-00.db.bak",
		"sousvide-2025-09-01T00-00-00-keep.db",
		".sousvide-2025-09-01T00-00-00.db.partial",
		"sousvide-2025-09-01T00:00:00.db",
		"sousvide-2025-13-01T00-00-00.db",
		"sousvide-2025-02-29T00-00-00.db",
		"sousvide-2025-04-31T00-00-00.db",
		"sousvide-2025-09-01T24-00-00.db",
		"sousvide-2025-09-01T00-60-00.db",
		"sousvide-+025-09-01T00-00-00.db",
		"sousvide-2025-09-01T00-00-0.db",
	] {
		assert_eq!(parse_backup_date(rejected), None, "{rejected}");
	}

	assert!(parse_backup_date("sousvide-2024-02-29T23-59-59.db").is_some());
}

#[test]
fn first_delay_follows_the_newest_backup() {
	let dir = TempDir::new();
	let day = Duration::from_hours(24);
	let now = u64::try_from(NOW).unwrap_or(0);

	// No directory, then an empty one
	assert_eq!(
		ok(first_delay(&dir.0.join("missing"), day, now)),
		FIRST_DELAY_FLOOR
	);
	assert_eq!(ok(first_delay(&dir.0, day, now)), FIRST_DELAY_FLOOR);

	// Due or overdue
	ok(fs::write(dir.0.join("sousvide-2026-09-25T14-29-00.db"), ""));
	assert_eq!(ok(first_delay(&dir.0, day, now)), FIRST_DELAY_FLOOR);

	// 11.5 hours until the newest is a day old
	ok(fs::write(dir.0.join("sousvide-2026-09-26T02-00-00.db"), ""));
	assert_eq!(
		ok(first_delay(&dir.0, day, now)),
		Duration::from_mins(11 * 60 + 30)
	);

	// A manual or staging name doesn't count
	ok(fs::write(
		dir.0.join("manual-sousvide-2026-09-26T14-00-00.db"),
		"",
	));
	ok(fs::write(
		dir.0.join(".sousvide-2026-09-26T14-00-00.db.partial"),
		"",
	));
	assert_eq!(
		ok(first_delay(&dir.0, day, now)),
		Duration::from_mins(11 * 60 + 30)
	);

	// A clock that went back: never more than the interval
	ok(fs::write(dir.0.join("sousvide-2026-09-28T00-00-00.db"), ""));
	assert_eq!(ok(first_delay(&dir.0, day, now)), day);
}

#[test]
fn retention_keeps_seven_daily_and_four_sundays() {
	// 2026-09-20 is a Sunday; 14 consecutive days ending on it
	let sunday = ms("2026-09-20", "02-00-00");
	assert!(is_sunday(sunday));
	let days: Vec<String> = (0..14)
		.rev()
		.map(|day| name(sunday - day * 24 * HOUR_MS))
		.collect();

	let (keep, remove) = select_retention(&days);
	let newest: Vec<String> = days.iter().rev().take(7).cloned().collect();

	for name in &newest {
		assert!(keep.contains(name), "{name}");
	}

	// The 7 newest include one Sunday; the other Sunday (2026-09-13) is kept as a weekly
	assert_eq!(keep.len(), 8);
	assert!(keep.contains(&name(ms("2026-09-13", "02-00-00"))));
	assert_eq!(keep.len() + remove.len(), days.len());

	// Eight Sundays: the 7 newest and no more than 4 weekly
	let sundays: Vec<String> = (0..8)
		.map(|week| name(sunday - week * 7 * 24 * HOUR_MS))
		.collect();
	let (keep, remove) = select_retention(&sundays);
	assert_eq!(keep.len(), 7);
	assert_eq!(remove, vec![name(sunday - 7 * 7 * 24 * HOUR_MS)]);
}

#[test]
fn retention_ignores_names_it_did_not_generate() {
	let mut files: Vec<String> = (0..9).map(|day| name(NOW - day * 24 * HOUR_MS)).collect();
	files.extend([
		"backup-bad.db".to_owned(),
		"not-a-backup.txt".to_owned(),
		"manual-sousvide-2025-09-01T00-00-00.db".to_owned(),
		"sousvide-2025-09-01T00-00-00.db.keep".to_owned(),
	]);

	let (keep, remove) = select_retention(&files);

	for foreign in &files[9..] {
		assert!(
			!keep.contains(foreign) && !remove.contains(foreign),
			"{foreign}"
		);
	}

	assert_eq!(keep.len() + remove.len(), 9);
}

#[test]
fn a_backup_is_private_verified_and_restorable() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("nested/backups");

	let outcome = ok(run_blocking(
		&db,
		&backups,
		1_790_433_000_000,
		&Stopping::never(),
	));

	assert_eq!(
		outcome.path,
		backups.join("sousvide-2026-09-26T14-30-00.db")
	);
	assert_eq!(outcome.pruned, 0);
	assert_eq!(names(&backups), vec!["sousvide-2026-09-26T14-30-00.db"]);
	assert_eq!(mode(&backups), 0o700);
	assert_eq!(mode(&dir.0.join("nested")), 0o700);
	assert_eq!(mode(&outcome.path), 0o600);
	assert_eq!(ok(fs::metadata(&outcome.path)).len(), outcome.bytes);

	let copy = ok(Connection::open_with_flags(
		&outcome.path,
		OpenFlags::SQLITE_OPEN_READ_ONLY,
	));
	let title: String = ok(copy.query_row(
		"SELECT title FROM channels WHERE id = 'UC_test_id'",
		[],
		|row| row.get(0),
	));
	assert_eq!(title, "Test Channel");
	let journal: String = ok(copy.query_row("PRAGMA journal_mode", [], |row| row.get(0)));
	assert_eq!(journal, "delete");
	drop(copy);

	// Reading it left no WAL beside it
	assert_eq!(names(&backups), vec!["sousvide-2026-09-26T14-30-00.db"]);
}

#[test]
fn an_existing_directory_keeps_its_permissions() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	ok(fs::create_dir(&backups));
	ok(fs::set_permissions(
		&backups,
		fs::Permissions::from_mode(0o750),
	));

	ok(run_blocking(
		&db,
		&backups,
		1_790_433_000_000,
		&Stopping::never(),
	));

	assert_eq!(mode(&backups), 0o750);
}

/// Seven good dated backups (one per day before `NOW`), copied from `db`.
fn seven_good(db: &Database, backups: &Path) -> Vec<String> {
	let first = ok(run_blocking(db, backups, 0, &Stopping::never()));
	let mut good = Vec::new();

	for day in 1..=7 {
		let name = name(NOW - day * 24 * HOUR_MS);
		ok(fs::copy(&first.path, backups.join(&name)));
		good.push(name);
	}

	ok(fs::remove_file(&first.path));
	good.sort();
	good
}

fn assert_rejected(db: &Database, backups: &Path, good: &[String], expected: &str) {
	let rejected = run_blocking(
		db,
		backups,
		u64::try_from(NOW).unwrap_or(0),
		&Stopping::never(),
	);

	match rejected {
		Err(JobError::Failed(message)) => assert!(message.contains(expected), "{message}"),
		other => panic!("expected a rejection, got {other:?}"),
	}

	// Nothing published, nothing pruned, no staging left (audit 02)
	assert_eq!(names(backups), good);
}

#[test]
fn a_copy_with_foreign_key_violations_never_displaces_a_good_one() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	let good = seven_good(&db, &backups);

	// Audit 04: system playlists whose user is gone; the app refuses to start on such a database
	ok(db.write_blocking(|connection| {
		connection.execute_batch(
			"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES ('gone', 'gone', 'x', 0, 0);
			INSERT INTO playlists (id, userId, kind, title, createdAt, updatedAt)
				VALUES ('p1', 'gone', 'liked', 'Liked', 0, 0), ('p2', 'gone', 'later', 'Later', 0, 0);
			PRAGMA foreign_keys = OFF;
			DELETE FROM users WHERE id = 'gone';
			PRAGMA foreign_keys = ON;",
		)?;
		Ok::<_, DbError>(())
	}));

	assert_rejected(
		&db,
		&backups,
		&good,
		"foreign_key_check found 2 violation(s)",
	);

	// The next good run rotates normally: 8 files, the oldest (a Saturday) goes
	ok(db.write_blocking(|connection| {
		connection.execute("DELETE FROM playlists WHERE userId = 'gone'", [])?;
		Ok::<_, DbError>(())
	}));
	let outcome = ok(run_blocking(
		&db,
		&backups,
		u64::try_from(NOW).unwrap_or(0),
		&Stopping::never(),
	));
	assert_eq!(outcome.pruned, 1);
	let mut expected: Vec<String> = good[1..].to_vec();
	expected.push(name(NOW));
	assert_eq!(names(&backups), expected);
}

#[test]
fn a_violated_check_constraint_is_caught() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	let good = seven_good(&db, &backups);

	// Audit 21: a rating of 7, which the schema forbids; a read-only check misses it
	ok(db.write_blocking(|connection| {
		connection.execute_batch(
			"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES ('u1', 'u1', 'x', 0, 0);
			INSERT INTO videos (id) VALUES ('v1');
			PRAGMA ignore_check_constraints = ON;
			INSERT INTO video_ratings (userId, videoId, value, ratedAt) VALUES ('u1', 'v1', 7, 0);
			PRAGMA ignore_check_constraints = OFF;",
		)?;
		Ok::<_, DbError>(())
	}));

	assert_rejected(&db, &backups, &good, "integrity_check failed");
}

#[test]
fn an_empty_database_is_no_backup() {
	let dir = TempDir::new();
	// Audit 03: a database with no app data, opened where the real one wasn't
	let empty = Database::new(dir.0.join("empty.db"));
	ok(empty.write_blocking(|connection| {
		connection.execute_batch("CREATE TABLE t (x)")?;
		Ok::<_, DbError>(())
	}));
	let backups = dir.0.join("backups");

	match run_blocking(&empty, &backups, 0, &Stopping::never()) {
		Err(JobError::Failed(message)) => assert!(message.contains("no applied migrations")),
		other => panic!("{other:?}"),
	}

	assert_eq!(names(&backups), Vec::<String>::new());

	// A source that doesn't exist fails, and isn't created
	let missing = Database::new(dir.0.join("missing.db"));
	assert!(matches!(
		run_blocking(&missing, &backups, 0, &Stopping::never()),
		Err(JobError::Db(DbError::Open { .. }))
	));
	assert!(!dir.0.join("missing.db").exists());
	assert_eq!(names(&backups), Vec::<String>::new());
}

#[test]
fn manual_files_survive_a_full_rotation() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	let good = seven_good(&db, &backups);
	let manual = [
		"manual-sousvide-2025-09-01T00-00-00.db",
		"sousvide-2025-09-01T00-00-00.db.keep",
		"before-upgrade.db",
	];

	for file in manual {
		ok(fs::write(backups.join(file), "operator's"));
	}

	// Three more days of backups
	for day in 0..3 {
		ok(run_blocking(
			&db,
			&backups,
			u64::try_from(NOW + day * 24 * HOUR_MS).unwrap_or(0),
			&Stopping::never(),
		));
	}

	let after = names(&backups);

	for file in manual {
		assert!(after.contains(&file.to_owned()), "{file}");
	}

	// The expired automatic ones are gone; the older Sunday is kept as a weekly
	assert!(!after.contains(&good[0]), "{after:?}");
	assert!(
		!after.contains(&name(ms("2026-09-21", "14-30-00"))),
		"{after:?}"
	);
	assert!(after.contains(&name(ms("2026-09-20", "14-30-00"))));
	assert_eq!(after.len(), manual.len() + 8);
}

#[test]
fn stale_staging_files_are_removed() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	ok(fs::create_dir_all(&backups));

	for stale in [
		".sousvide-2026-09-20T00-00-00.db.partial",
		".sousvide-2026-09-20T00-00-00.db.partial-journal",
		".sousvide-other.db.partial-wal",
	] {
		ok(fs::write(backups.join(stale), "half"));
	}

	ok(fs::write(backups.join(".keep"), ""));
	ok(run_blocking(&db, &backups, 0, &Stopping::never()));

	assert_eq!(
		names(&backups),
		vec![".keep", "sousvide-1970-01-01T00-00-00.db"]
	);
}

#[tokio::test]
async fn a_shutdown_stops_the_copy_and_leaves_nothing() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	let runner = Runner::new(None);
	let stopping = runner.stopping();
	runner.stop(STOP_WAIT).await;

	let stopped = run(&db, &backups, 0, &stopping).await;

	assert!(matches!(stopped, Err(JobError::Stopped)), "{stopped:?}");
	assert_eq!(names(&backups), Vec::<String>::new());
}

#[test]
fn writers_keep_going_while_a_large_backup_runs() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");

	// About 40 MiB of history
	ok(db.write_blocking(|connection| {
		connection.execute_batch(
			"CREATE TABLE filler (id INTEGER PRIMARY KEY, body BLOB);
			WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10000)
			INSERT INTO filler (body) SELECT randomblob(4096) FROM n;",
		)?;
		Ok::<_, DbError>(())
	}));

	// Another process's writer: its own connection, as Bun's
	let writing = Arc::new(AtomicBool::new(true));
	let writer = {
		let (path, writing) = (db.path().to_path_buf(), Arc::clone(&writing));
		std::thread::spawn(move || {
			let connection = ok(Connection::open(&path));
			ok(connection.busy_timeout(Duration::from_secs(5)));
			let mut slowest = Duration::ZERO;
			let mut writes = 0_u32;

			while writing.load(Ordering::Acquire) {
				let started = Instant::now();
				ok(connection.execute(
					"INSERT INTO channels (id, title, createdAt) VALUES (hex(randomblob(8)), 'w', 0)",
					[],
				));
				slowest = slowest.max(started.elapsed());
				writes += 1;
				std::thread::sleep(Duration::from_millis(2));
			}

			(writes, slowest)
		})
	};

	std::thread::sleep(Duration::from_millis(50));
	let started = Instant::now();
	let outcome = ok(run_blocking(&db, &backups, 0, &Stopping::never()));
	let took = started.elapsed();
	writing.store(false, Ordering::Release);
	let (write_count, slowest) = writer
		.join()
		.unwrap_or_else(|_| panic!("the writer panicked"));

	assert!(outcome.bytes > 40 * 1024 * 1024);
	// Writes went on during the copy and none waited on it
	assert!(write_count > 10, "{write_count} writes in {took:?}");
	assert!(
		slowest < Duration::from_millis(500),
		"slowest write {slowest:?}"
	);

	// The copy is the snapshot at its start: every filler row, and a consistent file
	let copy = ok(Connection::open(&outcome.path));
	let rows: i64 = ok(copy.query_row("SELECT count(*) FROM filler", [], |row| row.get(0)));
	assert_eq!(rows, 10_000);
}

// ---------------------------------------------------------------------------------------------------
// Compaction (M4.a): the published copy is `VACUUM`ed, as the app's `VACUUM INTO` copy was
// ---------------------------------------------------------------------------------------------------

#[test]
fn a_database_with_free_pages_gives_a_smaller_backup() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");

	// About 8 MiB written and deleted again: free pages the live file keeps
	ok(db.write_blocking(|connection| {
		connection.execute_batch(
			"CREATE TABLE filler (id INTEGER PRIMARY KEY, body BLOB);
			WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
			INSERT INTO filler (body) SELECT randomblob(4096) FROM n;
			DELETE FROM filler WHERE id > 10;
			PRAGMA wal_checkpoint(TRUNCATE);",
		)?;
		Ok::<_, DbError>(())
	}));
	let live = ok(fs::metadata(db.path())).len();
	let free: i64 = ok(db.read_blocking(|connection| {
		Ok::<_, DbError>(connection.query_row("PRAGMA freelist_count", [], |row| row.get(0))?)
	}));
	assert!(free > 1500, "{free} free pages");

	let outcome = ok(run_blocking(&db, &backups, 0, &Stopping::never()));

	assert!(
		outcome.bytes * 4 < live,
		"backup {} bytes, live {live}",
		outcome.bytes
	);
	assert_eq!(names(&backups), vec!["sousvide-1970-01-01T00-00-00.db"]);
	let copy = ok(Connection::open_with_flags(
		&outcome.path,
		OpenFlags::SQLITE_OPEN_READ_ONLY,
	));
	let (free, rows, title): (i64, i64, String) = ok(copy.query_row(
		"SELECT (SELECT freelist_count FROM pragma_freelist_count), (SELECT count(*) FROM filler),
			(SELECT title FROM channels WHERE id = 'UC_test_id')",
		[],
		|row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
	));
	assert_eq!((free, rows, title.as_str()), (0, 10, "Test Channel"));
	// The live database is untouched: still its size, still its free pages
	assert_eq!(ok(fs::metadata(db.path())).len(), live);
}

#[tokio::test]
async fn a_shutdown_stops_the_compaction() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let raw = dir.0.join("raw.db");
	let staging = dir.0.join("staging.db");
	// Enough rows that the copy runs past the progress handler's first check
	ok(db.write_blocking(|connection| {
		connection.execute_batch(
			"CREATE TABLE filler (id INTEGER PRIMARY KEY, body BLOB);
			WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
			INSERT INTO filler (body) SELECT randomblob(64) FROM n;",
		)?;
		Ok::<_, DbError>(())
	}));
	ok(fs::write(&raw, ""));
	ok(copy(&db, &raw, &Stopping::never()));
	ok(fs::write(&staging, ""));
	let runner = Runner::new(None);
	let stopping = runner.stopping();
	runner.stop(STOP_WAIT).await;

	let stopped = compact(&raw, &staging, &stopping);

	assert!(matches!(stopped, Err(JobError::Stopped)), "{stopped:?}");
}

// ---------------------------------------------------------------------------------------------------
// main's `backup.verify.spec.ts` (3675fa4), case for case: a copy that fails verification, or fails
// part way, leaves every existing backup byte for byte as it was; the next good run rotates; abandoned
// staging copies of the app's job go, and only those
// ---------------------------------------------------------------------------------------------------

/// A distinctive four-byte integer key, so its bytes are easy to find in the index page.
const KEY: i32 = 0x0123_4567;

/// 2026-01-12T02:00:00Z, a Monday: the day after the seeded week.
fn monday_after() -> u64 {
	u64::try_from(ms("2026-01-12", "02-00-00")).unwrap_or(0)
}

/// Every file in `dir`, hidden ones included, with its bytes.
fn snapshot(dir: &Path) -> std::collections::BTreeMap<String, Vec<u8>> {
	names(dir)
		.into_iter()
		.map(|name| {
			let bytes = ok(fs::read(dir.join(&name)));
			(name, bytes)
		})
		.collect()
}

/// Seven real backups, Monday 2026-01-05 to Sunday 2026-01-11 at 02:00, so one more makes the
/// Monday the first to go.
fn seed_week(db: &Database, backups: &Path) {
	for day in 5..=11 {
		let at = ms(&format!("2026-01-{day:02}"), "02-00-00");
		ok(run_blocking(
			db,
			backups,
			u64::try_from(at).unwrap_or(0),
			&Stopping::never(),
		));
	}
	assert_eq!(names(backups).len(), 7);
}

const OLDEST: &str = "sousvide-2026-01-05T02-00-00.db";

/// Changes one key in an index page, so the index no longer matches its table.
fn corrupt_index(copy: &Path) -> Result<(), JobError> {
	let (start, size) = {
		let db = Connection::open(copy)?;
		db.execute_batch(&format!(
			"PRAGMA journal_mode = DELETE;
			CREATE TABLE damage (n INTEGER);
			CREATE INDEX damage_n ON damage (n);
			INSERT INTO damage VALUES ({KEY});"
		))?;
		let root: i64 = db.query_row(
			"SELECT rootpage FROM sqlite_schema WHERE name = 'damage_n'",
			[],
			|row| row.get(0),
		)?;
		let size: i64 = db.query_row("PRAGMA page_size", [], |row| row.get(0))?;
		let index = |value: i64| usize::try_from(value).unwrap_or(0);
		(index((root - 1) * size), index(size))
	};

	let mut bytes = ok(fs::read(copy));
	let at = bytes[start..start + size]
		.windows(4)
		.position(|window| window == KEY.to_be_bytes())
		.unwrap_or_else(|| panic!("index key not found in its root page"))
		+ start;
	bytes[at..at + 4].copy_from_slice(&(KEY + 1).to_be_bytes());
	ok(fs::write(copy, bytes));
	Ok(())
}

/// Overwrites the copy with bytes SQLite cannot open, so `integrity_check` itself fails.
fn garble(copy: &Path) {
	let file = ok(fs::OpenOptions::new().write(true).open(copy));
	ok(file.set_len(0));
	ok(file.set_len(8192));
}

/// Cuts the copy short and fails, as an interrupted copy would.
fn interrupt(copy: &Path) -> Result<(), JobError> {
	ok(ok(fs::OpenOptions::new().write(true).open(copy)).set_len(1024));
	Err(JobError::io(
		"write the copy",
		io::Error::other("disk I/O error"),
	))
}

fn back_up(
	db: &Database,
	backups: &Path,
	damage: &dyn Fn(&Path) -> Result<(), JobError>,
) -> Result<BackupOutcome, JobError> {
	run_checked(db, backups, monday_after(), &Stopping::never(), damage)
}

#[test]
fn rejects_a_copy_that_fails_integrity_check_and_leaves_every_backup_alone() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	seed_week(&db, &backups);
	let originals = snapshot(&backups);

	match back_up(&db, &backups, &corrupt_index) {
		Err(JobError::Failed(message)) => {
			assert!(message.contains("integrity_check failed"), "{message}");
		}
		other => panic!("expected a rejection, got {other:?}"),
	}
	assert_eq!(snapshot(&backups), originals);
}

#[test]
fn leaves_every_backup_alone_when_integrity_check_fails_to_run() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	seed_week(&db, &backups);
	let originals = snapshot(&backups);

	let error = back_up(&db, &backups, &|copy| {
		garble(copy);
		Ok(())
	})
	.map(|outcome| outcome.path);
	assert!(
		matches!(&error, Err(error) if error.to_string().contains("not a database")),
		"{error:?}"
	);
	assert_eq!(snapshot(&backups), originals);
}

#[test]
fn leaves_every_backup_alone_when_the_copy_fails_partway() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	seed_week(&db, &backups);
	let originals = snapshot(&backups);

	let error = back_up(&db, &backups, &interrupt).map(|outcome| outcome.path);
	assert!(
		matches!(&error, Err(error) if error.to_string() == "cannot write the copy: disk I/O error"),
		"{error:?}"
	);
	assert_eq!(snapshot(&backups), originals);
}

#[test]
fn rotates_normally_on_the_next_good_run() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	seed_week(&db, &backups);
	let originals = snapshot(&backups);
	assert!(back_up(&db, &backups, &corrupt_index).is_err());

	let outcome = ok(back_up(&db, &backups, &|_| Ok(())));

	assert_eq!(outcome.pruned, 1);
	let mut expected = originals;
	expected.remove(OLDEST);
	expected.insert(
		"sousvide-2026-01-12T02-00-00.db".to_owned(),
		ok(fs::read(&outcome.path)),
	);
	assert_eq!(snapshot(&backups), expected);
}

#[test]
fn deletes_staging_copies_abandoned_by_the_apps_job_and_only_those() {
	let dir = TempDir::new();
	let db = source(&dir.0);
	let backups = dir.0.join("backups");
	seed_week(&db, &backups);
	let now = i64::try_from(monday_after()).unwrap_or(0);

	// Same format as `runBackup`'s: copies another process started a minute and just under six
	// hours ago, which it may still be writing
	let recent = format!("{}.partial", name(now - 60_000));
	let almost = format!("{}.partial", name(now - 6 * HOUR_MS + 1000));
	let abandoned = "sousvide-2026-01-04T02-00-00.db.partial";
	let gone = [
		abandoned.to_owned(),
		format!("{abandoned}-journal"),
		format!("{}.partial", name(now - 6 * HOUR_MS - 1000)),
		// The engine's own leftovers go whatever their age
		".sousvide-2026-01-12T01-59-00.db.copy.partial".to_owned(),
	];
	let kept = [
		recent,
		almost,
		"manual-sousvide-2026-01-04T02-00-00.db.partial".to_owned(),
		"notes.db.partial".to_owned(),
		"sousvide-2026-13-04T02-00-00.db.partial".to_owned(),
		"sousvide-2026-01-04T02-00-00.db.partial.keep".to_owned(),
		"xsousvide-2026-01-04T02-00-00.db.partial".to_owned(),
	];

	for name in gone.iter().chain(&kept) {
		ok(fs::write(backups.join(name), name));
	}

	let before = snapshot(&backups);
	let outcome = ok(back_up(&db, &backups, &|_| Ok(())));

	let mut expected = before;
	expected.remove(OLDEST);
	for name in &gone {
		expected.remove(name);
	}
	expected.insert(
		"sousvide-2026-01-12T02-00-00.db".to_owned(),
		ok(fs::read(&outcome.path)),
	);
	assert_eq!(snapshot(&backups), expected);
}
