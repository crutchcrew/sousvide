//! The engine's database layer against the app's: the same migrations applied by drizzle (through the
//! app's own `src/server/db/index.ts`, run by Bun) and by the engine's migrator must give the same
//! database, either one must take over from the other part way, and Bun and the engine must be able to
//! write one file at the same time.
//!
//! These tests need `bun` (and `bun install` done at the repository root). Without it they print why
//! and pass, so `cargo test` still runs on a machine with only Rust.

use std::io::{BufRead as _, BufReader, Write as _};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use rusqlite::{Connection, OpenFlags};
use sousvide_engine::db::{Database, DbError, MigrationReport};

fn repo() -> PathBuf {
	Path::new(env!("CARGO_MANIFEST_DIR"))
		.parent()
		.unwrap_or_else(|| panic!("no repository root"))
		.to_path_buf()
}

fn migrations() -> PathBuf {
	repo().join("packages/app/src/db/migrations")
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
			"skipped: needs `bun` on PATH and `bun install` at the repository root to run the app's migrator"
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
			"sousvide-sqlite-{label}-{:016x}",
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

/// Runs the app's database module on `database` with Bun: drizzle migrates it from `dir` unless
/// `engine_owns` lists `migrations`.
fn ts_migrate(database: &Path, dir: &Path, engine_owns: &str) {
	let output = ok(Command::new("bun")
		.arg(repo().join("engine/tests/fixtures/migrate-ts.ts"))
		.current_dir(repo())
		.env("SOUSVIDE_DATABASE_PATH", database)
		.env("SOUSVIDE_MIGRATIONS_PATH", dir)
		.env("SOUSVIDE_ENGINE_OWNS", engine_owns)
		.env_remove("NODE_ENV")
		.output());

	assert!(
		output.status.success(),
		"the app's migrator failed: {}{}",
		String::from_utf8_lossy(&output.stdout),
		String::from_utf8_lossy(&output.stderr)
	);
}

async fn rust_migrate(database: &Path, dir: &Path) -> MigrationReport {
	let db = Database::new(database);
	let report = ok(db.migrate(dir.to_path_buf()).await);
	ok(db.close(true).await);
	report
}

fn read_only(database: &Path) -> Connection {
	ok(Connection::open_with_flags(
		database,
		OpenFlags::SQLITE_OPEN_READ_ONLY,
	))
}

/// A `sqlite_master` row: type, name, table, root page, SQL.
type SchemaRow = (String, String, String, Option<i64>, Option<String>);

/// Every schema object, as SQLite stores it.
fn schema(database: &Path) -> Vec<SchemaRow> {
	let connection = read_only(database);
	let mut statement = ok(connection.prepare(
		"SELECT type, name, tbl_name, rootpage, sql FROM sqlite_master ORDER BY type, name",
	));
	ok(statement
		.query_map([], |row| {
			Ok((
				row.get(0)?,
				row.get(1)?,
				row.get(2)?,
				row.get(3)?,
				row.get(4)?,
			))
		})
		.and_then(Iterator::collect))
}

/// `__drizzle_migrations` without `applied_at` (the time it ran), plus each value's storage class.
fn recorded(database: &Path) -> Vec<(i64, String, String, i64, String, String)> {
	let connection = read_only(database);
	let mut statement = ok(connection.prepare(
		"SELECT id, hash, typeof(created_at), created_at, name, typeof(applied_at) FROM __drizzle_migrations ORDER BY id",
	));
	ok(statement
		.query_map([], |row| {
			Ok((
				row.get(0)?,
				row.get(1)?,
				row.get(2)?,
				row.get(3)?,
				row.get(4)?,
				row.get(5)?,
			))
		})
		.and_then(Iterator::collect))
}

fn applied_at(database: &Path) -> Vec<String> {
	let connection = read_only(database);
	let mut statement =
		ok(connection.prepare("SELECT applied_at FROM __drizzle_migrations ORDER BY id"));
	ok(statement
		.query_map([], |row| row.get(0))
		.and_then(Iterator::collect))
}

fn is_iso_string(text: &str) -> bool {
	let bytes = text.as_bytes();
	bytes.len() == 24
		&& bytes.iter().enumerate().all(|(index, byte)| match index {
			4 | 7 => *byte == b'-',
			10 => *byte == b'T',
			13 | 16 => *byte == b':',
			19 => *byte == b'.',
			23 => *byte == b'Z',
			_ => byte.is_ascii_digit(),
		})
}

/// A copy of the app's migrations with only the first `count` folders.
fn first_migrations(into: &Path, count: usize) -> PathBuf {
	let dir = into.join("partial-migrations");
	let mut names: Vec<_> = ok(std::fs::read_dir(migrations()))
		.filter_map(|entry| entry.ok().map(|entry| entry.file_name()))
		.collect();
	names.sort();

	for name in names.into_iter().take(count) {
		let target = dir.join(&name);
		ok(std::fs::create_dir_all(&target));
		ok(std::fs::copy(
			migrations().join(&name).join("migration.sql"),
			target.join("migration.sql"),
		));
	}

	dir
}

#[tokio::test]
async fn a_fresh_database_migrates_to_the_same_schema_and_rows_as_drizzle() {
	if !bun_available() {
		return;
	}

	let dir = TempDir::new("parity");
	let (ts, rust) = (dir.0.join("ts.db"), dir.0.join("rust.db"));

	ts_migrate(&ts, &migrations(), "");
	let report = rust_migrate(&rust, &migrations()).await;

	let count = recorded(&ts).len();
	assert!(count >= 11, "drizzle recorded {count} migrations");
	assert_eq!(report.applied.len(), count);
	assert_eq!(schema(&rust), schema(&ts));
	assert_eq!(recorded(&rust), recorded(&ts));

	// Both write applied_at as `Date.toISOString()` does
	for time in applied_at(&ts).iter().chain(&applied_at(&rust)) {
		assert!(is_iso_string(time), "{time}");
	}

	// Each recognizes the other's database as up to date
	let again = rust_migrate(&ts, &migrations()).await;
	assert_eq!(
		again,
		MigrationReport {
			applied: vec![],
			already: count
		}
	);
	let before = (schema(&rust), recorded(&rust), applied_at(&rust));
	ts_migrate(&rust, &migrations(), "");
	assert_eq!((schema(&rust), recorded(&rust), applied_at(&rust)), before);
}

#[tokio::test]
async fn a_partly_migrated_database_continues_with_the_other_migrator() {
	if !bun_available() {
		return;
	}

	let dir = TempDir::new("partial");
	let partial = first_migrations(&dir.0, 5);
	let reference = dir.0.join("reference.db");
	ts_migrate(&reference, &migrations(), "");

	// drizzle first, then the engine
	let ts_then_rust = dir.0.join("ts-then-rust.db");
	ts_migrate(&ts_then_rust, &partial, "");
	let report = rust_migrate(&ts_then_rust, &migrations()).await;
	assert_eq!(report.already, 5);
	assert_eq!(report.applied.len(), recorded(&reference).len() - 5);
	assert_eq!(schema(&ts_then_rust), schema(&reference));
	assert_eq!(recorded(&ts_then_rust), recorded(&reference));

	// The engine first, then drizzle
	let rust_then_ts = dir.0.join("rust-then-ts.db");
	rust_migrate(&rust_then_ts, &partial).await;
	ts_migrate(&rust_then_ts, &migrations(), "");
	assert_eq!(schema(&rust_then_ts), schema(&reference));
	assert_eq!(recorded(&rust_then_ts), recorded(&reference));
}

#[tokio::test]
async fn bun_leaves_migrations_to_the_engine_when_it_owns_them() {
	if !bun_available() {
		return;
	}

	let dir = TempDir::new("owned");
	let database = dir.0.join("app.db");

	// Bun opens (and creates) the file with its PRAGMAs, but migrates nothing
	ts_migrate(&database, &migrations(), "proxy,migrations");
	assert_eq!(schema(&database).len(), 0);

	// Once the engine has migrated, Bun starts on it as it is
	let report = rust_migrate(&database, &migrations()).await;
	let before = (schema(&database), recorded(&database));
	ts_migrate(&database, &migrations(), "migrations");
	assert_eq!((schema(&database), recorded(&database)), before);
	assert_eq!(report.applied.len(), before.1.len());
}

#[tokio::test]
async fn bun_and_the_engine_write_one_database_at_once() {
	const ROWS: usize = 600;

	if !bun_available() {
		return;
	}

	let dir = TempDir::new("two-writers");
	let path = dir.0.join("app.db");
	let db = Database::new(&path);
	ok(db
		.write(|c| {
			c.execute_batch(
				"CREATE TABLE writes (id INTEGER PRIMARY KEY, writer TEXT NOT NULL, n INTEGER NOT NULL)",
			)
			.map_err(DbError::from)
		})
		.await);

	let mut bun = ok(Command::new("bun")
		.arg(repo().join("engine/tests/fixtures/sqlite-writer.ts"))
		.arg(&path)
		.arg(ROWS.to_string())
		.stdin(Stdio::piped())
		.stdout(Stdio::piped())
		.spawn());
	let mut lines =
		BufReader::new(bun.stdout.take().unwrap_or_else(|| panic!("no stdout"))).lines();
	assert_eq!(
		ok(lines.next().unwrap_or_else(|| panic!("bun said nothing"))),
		"ready"
	);

	// Start both at once: Bun from its stdin, the engine right after
	let mut stdin = bun.stdin.take().unwrap_or_else(|| panic!("no stdin"));
	ok(stdin.write_all(b"go\n"));
	drop(stdin);

	let mut writes = Vec::new();

	for chunk in 0..i64::try_from(ROWS / 3).unwrap_or(0) {
		let db = db.clone();
		writes.push(tokio::spawn(async move {
			db.write(move |c| {
				c.execute(
					"INSERT INTO writes (writer, n) VALUES ('engine', ?1)",
					[chunk * 3],
				)
				.map_err(DbError::from)
			})
			.await?;
			db.transaction(move |tx| {
				tx.execute(
					"INSERT INTO writes (writer, n) VALUES ('engine', ?1)",
					[chunk * 3 + 1],
				)?;
				tx.execute(
					"INSERT INTO writes (writer, n) VALUES ('engine', ?1)",
					[chunk * 3 + 2],
				)?;
				Ok::<_, DbError>(())
			})
			.await
		}));
	}

	for write in writes {
		ok(ok(write.await));
	}

	assert_eq!(
		ok(lines.next().unwrap_or_else(|| panic!("bun stopped"))),
		"done"
	);
	assert!(ok(bun.wait()).success());

	let counts: Vec<(String, i64)> = ok(db
		.read(|c| {
			let mut statement =
				c.prepare("SELECT writer, count(*) FROM writes GROUP BY writer ORDER BY writer")?;
			let rows = statement
				.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
				.collect::<Result<Vec<_>, _>>()?;
			Ok::<_, DbError>(rows)
		})
		.await);
	let rows = i64::try_from(ROWS).unwrap_or(i64::MAX);
	assert_eq!(
		counts,
		[("bun".to_owned(), rows), ("engine".to_owned(), rows)]
	);

	// Bun has exited; the engine checkpoints and closes last, and the WAL goes away
	let wal = dir.0.join("app.db-wal");
	assert!(wal.exists());
	ok(db.close(true).await);
	assert!(!wal.exists());
}

/// Why the engine's transactions are `BEGIN IMMEDIATE`: a deferred transaction that read before
/// another connection committed can't write, and the busy timeout can't help it.
#[test]
fn a_deferred_read_then_write_fails_where_an_immediate_one_waits() {
	let dir = TempDir::new("deferred");
	let path = dir.0.join("app.db");
	let open = || {
		let connection = ok(Connection::open(&path));
		ok(connection.busy_timeout(std::time::Duration::from_secs(5)));
		ok(connection.pragma_update(None, "journal_mode", "WAL"));
		connection
	};
	let (mut first, second) = (open(), open());
	ok(first.execute_batch("CREATE TABLE t (n INTEGER)"));

	let deferred = ok(first.transaction());
	let _: i64 = ok(deferred.query_row("SELECT count(*) FROM t", [], |row| row.get(0)));
	ok(second.execute("INSERT INTO t VALUES (1)", []));
	let error = deferred
		.execute("INSERT INTO t VALUES (2)", [])
		.err()
		.unwrap_or_else(|| panic!("the stale snapshot wrote"));
	assert_eq!(
		error.sqlite_error_code(),
		Some(rusqlite::ErrorCode::DatabaseBusy)
	);
	drop(deferred);

	let immediate = ok(first.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate));
	let _: i64 = ok(immediate.query_row("SELECT count(*) FROM t", [], |row| row.get(0)));
	ok(immediate.execute("INSERT INTO t VALUES (2)", []));
	ok(immediate.commit());
}
