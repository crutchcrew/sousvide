use std::path::Path;

use rusqlite::OptionalExtension as _;
use sha2::Digest as _;

use super::migrate::{self, MIGRATIONS_TABLE};
use super::*;
use crate::images::test_support::TempDir;

fn ok<T, E: fmt::Display>(result: Result<T, E>) -> T {
	result.unwrap_or_else(|e| panic!("{e}"))
}

async fn count(db: &Database, table: &'static str) -> i64 {
	ok(db
		.read(move |c| {
			Ok::<_, DbError>(
				c.query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
					row.get(0)
				})?,
			)
		})
		.await)
}

async fn with_table(dir: &TempDir) -> Database {
	let db = Database::new(dir.0.join("app.db"));
	ok(db
		.write(|c| {
			c.execute_batch("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT UNIQUE)")
				.map_err(DbError::from)
		})
		.await);
	db
}

#[tokio::test]
async fn the_writer_sets_the_apps_pragmas() {
	let dir = TempDir::new("db-pragmas");
	let db = with_table(&dir).await;
	let (journal, synchronous, foreign_keys, busy): (String, i64, i64, i64) = ok(db
		.write(|c| {
			Ok::<_, DbError>((
				c.query_row("PRAGMA journal_mode", [], |r| r.get(0))?,
				c.query_row("PRAGMA synchronous", [], |r| r.get(0))?,
				c.query_row("PRAGMA foreign_keys", [], |r| r.get(0))?,
				c.query_row("PRAGMA busy_timeout", [], |r| r.get(0))?,
			))
		})
		.await);

	assert_eq!(journal, "wal");
	// NORMAL
	assert_eq!(synchronous, 1);
	assert_eq!(foreign_keys, 1);
	assert_eq!(busy, 5000);
}

#[tokio::test]
async fn readers_are_read_only() {
	let dir = TempDir::new("db-readonly");
	let db = with_table(&dir).await;
	let written = db
		.read(|c| {
			c.execute("INSERT INTO t (v) VALUES ('x')", [])
				.map_err(DbError::from)
		})
		.await;

	assert!(written.is_err());
	assert_eq!(count(&db, "t").await, 0);
}

#[tokio::test]
async fn a_missing_database_is_an_open_error_and_is_not_created() {
	let dir = TempDir::new("db-missing");
	let path = dir.0.join("absent.db");
	let db = Database::new(&path);
	let read = db
		.read(|c| {
			c.query_row("SELECT 1", [], |r| r.get::<_, i64>(0))
				.map_err(DbError::from)
		})
		.await;

	assert!(matches!(read, Err(DbError::Open { .. })), "{read:?}");
	assert!(!path.exists());
}

#[tokio::test]
async fn a_reader_that_failed_is_not_reused() {
	let dir = TempDir::new("db-reader-error");
	let db = with_table(&dir).await;

	// Prime the pool with one connection, and mark it
	ok(db
		.read(|c| {
			c.execute_batch("PRAGMA user_version")
				.map_err(DbError::from)
		})
		.await);
	assert_eq!(lock(&db.inner.idle).len(), 1);

	let failed = db
		.read(|c| {
			c.execute_batch("SELECT * FROM missing_table")
				.map_err(DbError::from)
		})
		.await;
	assert!(failed.is_err());
	assert!(
		lock(&db.inner.idle).is_empty(),
		"the failed connection went back to the pool"
	);
}

#[tokio::test]
async fn a_reader_left_in_a_transaction_is_not_reused() {
	let dir = TempDir::new("db-reader-tx");
	let db = with_table(&dir).await;

	ok(db
		.read(|c| c.execute_batch("BEGIN").map_err(DbError::from))
		.await);
	assert!(lock(&db.inner.idle).is_empty());

	// Later readers see new writes, which they wouldn't from inside the old snapshot
	ok(db
		.write(|c| {
			c.execute("INSERT INTO t (v) VALUES ('a')", [])
				.map_err(DbError::from)
		})
		.await);
	assert_eq!(count(&db, "t").await, 1);
}

#[tokio::test]
async fn readers_are_pooled_up_to_the_limit() {
	let dir = TempDir::new("db-pool");
	let path = dir.0.join("app.db");
	let db = Database::with_readers(&path, 2);
	ok(db
		.write(|c| {
			c.execute_batch("CREATE TABLE t (id INTEGER)")
				.map_err(DbError::from)
		})
		.await);

	let barrier = Arc::new(std::sync::Barrier::new(4));
	let reads: Vec<_> = (0..4)
		.map(|_| {
			let (db, barrier) = (db.clone(), Arc::clone(&barrier));
			tokio::spawn(async move {
				db.read(move |c| {
					barrier.wait();
					Ok::<_, DbError>(
						c.query_row("SELECT count(*) FROM t", [], |r| r.get::<_, i64>(0))?,
					)
				})
				.await
			})
		})
		.collect();

	for read in reads {
		assert_eq!(ok(ok(read.await)), 0);
	}

	assert_eq!(lock(&db.inner.idle).len(), 2);
}

#[tokio::test]
async fn a_failed_transaction_rolls_back_and_the_writer_recovers() {
	let dir = TempDir::new("db-tx");
	let db = with_table(&dir).await;

	let failed = db
		.transaction(|tx| {
			tx.execute("INSERT INTO t (v) VALUES ('a')", [])?;
			tx.execute("INSERT INTO t (v) VALUES ('a')", [])?;
			Ok::<_, DbError>(())
		})
		.await;
	let error = failed
		.err()
		.unwrap_or_else(|| panic!("the duplicate was accepted"));
	assert!(error.is_constraint(), "{error}");
	assert_eq!(count(&db, "t").await, 0);

	ok(db
		.transaction(|tx| {
			tx.execute("INSERT INTO t (v) VALUES ('a')", [])?;
			tx.execute("INSERT INTO t (v) VALUES ('b')", [])?;
			Ok::<_, DbError>(())
		})
		.await);
	assert_eq!(count(&db, "t").await, 2);
}

#[tokio::test]
async fn a_write_that_leaves_a_transaction_open_is_rolled_back() {
	let dir = TempDir::new("db-open-tx");
	let db = with_table(&dir).await;

	ok(db
		.write(|c| {
			c.execute_batch("BEGIN; INSERT INTO t (v) VALUES ('a');")
				.map_err(DbError::from)
		})
		.await);
	assert_eq!(count(&db, "t").await, 0);
	ok(db
		.write(|c| {
			c.execute("INSERT INTO t (v) VALUES ('b')", [])
				.map_err(DbError::from)
		})
		.await);
	assert_eq!(count(&db, "t").await, 1);
}

#[tokio::test]
async fn callers_can_use_their_own_error_type() {
	#[derive(Debug)]
	enum JobError {
		Db(DbError),
		NotFound,
	}

	impl From<DbError> for JobError {
		fn from(error: DbError) -> Self {
			Self::Db(error)
		}
	}

	let dir = TempDir::new("db-own-error");
	let db = with_table(&dir).await;
	let found = db
		.read(|c| {
			c.query_row("SELECT v FROM t WHERE id = 1", [], |r| {
				r.get::<_, String>(0)
			})
			.optional()
			.map_err(|e| JobError::Db(e.into()))?
			.ok_or(JobError::NotFound)
		})
		.await;

	assert!(matches!(found, Err(JobError::NotFound)));
	let missing = Database::new(dir.0.join("nope.db"))
		.read(|_| Ok::<_, JobError>(()))
		.await;
	assert!(matches!(missing, Err(JobError::Db(DbError::Open { .. }))));
}

#[tokio::test]
async fn close_checkpoints_removes_the_wal_and_refuses_later_calls() {
	let dir = TempDir::new("db-close");
	let db = with_table(&dir).await;
	ok(db
		.write(|c| {
			c.execute("INSERT INTO t (v) VALUES ('a')", [])
				.map_err(DbError::from)
		})
		.await);
	assert_eq!(count(&db, "t").await, 1);
	assert!(db.file_sizes().await.wal > 0);

	ok(db.close(true).await);

	assert!(!dir.0.join("app.db-wal").exists(), "the WAL is still there");
	assert!(matches!(
		db.read(|_| Ok::<_, DbError>(())).await,
		Err(DbError::Closed)
	));
	assert!(matches!(
		db.write(|_| Ok::<_, DbError>(())).await,
		Err(DbError::Closed)
	));
	// Twice is harmless
	ok(db.close(true).await);

	let reopened = Database::new(dir.0.join("app.db"));
	assert_eq!(count(&reopened, "t").await, 1);
}

#[tokio::test]
async fn file_sizes_of_a_missing_database_are_zero() {
	let dir = TempDir::new("db-sizes");
	assert_eq!(
		Database::new(dir.0.join("none.db")).file_sizes().await,
		FileSizes::default()
	);
}

// The migrator, on migration folders written here

fn folder(root: &Path, name: &str, sql: &str) {
	let dir = root.join(name);
	ok(std::fs::create_dir_all(&dir));
	ok(std::fs::write(dir.join("migration.sql"), sql));
}

const FIRST: &str = "CREATE TABLE `a` (\n\t`id` integer PRIMARY KEY\n);\n--> statement-breakpoint\nCREATE TABLE `b` (\n\t`id` integer PRIMARY KEY,\n\t`aId` integer REFERENCES `a`(`id`)\n);\n";
const SECOND: &str = "ALTER TABLE `a` ADD `name` text;";

async fn rows(db: &Database) -> Vec<(i64, String, i64, String, String)> {
	ok(db
		.read(|c| {
			let mut statement = c.prepare(&format!(
				"SELECT id, hash, created_at, name, applied_at FROM {MIGRATIONS_TABLE} ORDER BY id"
			))?;
			let rows = statement
				.query_map([], |r| {
					Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
				})?
				.collect::<Result<Vec<_>, _>>()?;
			Ok::<_, DbError>(rows)
		})
		.await)
}

#[tokio::test]
async fn migrates_a_fresh_database_then_only_what_is_new() {
	let dir = TempDir::new("db-migrate");
	let migrations = dir.0.join("migrations");
	folder(&migrations, "20260101000000_first", FIRST);
	// Not migrations: a file, and a folder without migration.sql
	ok(std::fs::write(migrations.join("README.md"), "x"));
	ok(std::fs::create_dir_all(
		migrations.join("20250101000000_empty"),
	));

	let db = Database::new(dir.0.join("app.db"));
	let report = ok(db.migrate(migrations.clone()).await);
	assert_eq!(report.applied, ["20260101000000_first"]);
	assert_eq!(report.already, 0);

	let first = rows(&db).await;
	assert_eq!(first.len(), 1);
	let (id, hash, created_at, name, applied_at) = &first[0];
	assert_eq!(*id, 1);
	assert_eq!(
		hash,
		&format!("{:x}", sha2::Sha256::digest(FIRST.as_bytes()))
	);
	assert_eq!(*created_at, 1_767_225_600_000);
	assert_eq!(name, "20260101000000_first");
	assert_eq!(applied_at.len(), "2026-01-01T00:00:00.000Z".len());
	assert!(applied_at.ends_with('Z'));

	// Nothing new: nothing changes
	let again = ok(db.migrate(migrations.clone()).await);
	assert_eq!(
		again,
		MigrationReport {
			applied: vec![],
			already: 1
		}
	);
	assert_eq!(rows(&db).await, first);

	folder(&migrations, "20260102000000_second", SECOND);
	let next = ok(db.migrate(migrations).await);
	assert_eq!(next.applied, ["20260102000000_second"]);
	assert_eq!(next.already, 1);
	assert_eq!(rows(&db).await.len(), 2);
	ok(db
		.write(|c| {
			c.execute("INSERT INTO a (id, name) VALUES (1, 'x')", [])
				.map_err(DbError::from)
		})
		.await);

	// Foreign keys are on afterwards
	let violation = db
		.write(|c| {
			c.execute("INSERT INTO b (id, aId) VALUES (1, 99)", [])
				.map_err(DbError::from)
		})
		.await;
	assert!(violation.is_err_and(|e| e.is_constraint()));
}

#[tokio::test]
async fn a_failing_migration_applies_nothing() {
	let dir = TempDir::new("db-migrate-fail");
	let migrations = dir.0.join("migrations");
	folder(&migrations, "20260101000000_first", FIRST);
	folder(
		&migrations,
		"20260102000000_broken",
		"CREATE TABLE `c` (`id` integer);\n--> statement-breakpoint\nNOT SQL;",
	);

	let db = Database::new(dir.0.join("app.db"));
	let error = db
		.migrate(migrations)
		.await
		.err()
		.unwrap_or_else(|| panic!("migrated"));
	assert!(
		matches!(&error, DbError::Migration(MigrationError::Statement { migration, piece: 1, .. }) if migration == "20260102000000_broken"),
		"{error}"
	);

	let tables: Vec<String> = ok(db
		.read(|c| {
			let mut s =
				c.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")?;
			let names = s
				.query_map([], |r| r.get(0))?
				.collect::<Result<Vec<_>, _>>()?;
			Ok::<_, DbError>(names)
		})
		.await);
	// The migrations table is created before the transaction, as drizzle creates it
	assert_eq!(tables, [MIGRATIONS_TABLE]);
	assert_eq!(rows(&db).await.len(), 0);
}

#[tokio::test]
async fn an_empty_piece_fails_as_in_bun() {
	let dir = TempDir::new("db-migrate-empty");
	let migrations = dir.0.join("migrations");
	folder(
		&migrations,
		"20260101000000_first",
		"CREATE TABLE `a` (`id` integer);\n--> statement-breakpoint\n\n",
	);

	let error = Database::new(dir.0.join("app.db"))
		.migrate(migrations)
		.await
		.err()
		.unwrap_or_else(|| panic!("migrated"));
	assert!(
		matches!(
			error,
			DbError::Migration(MigrationError::EmptyStatement { piece: 1, .. })
		),
		"{error}"
	);
}

#[tokio::test]
async fn only_the_first_statement_of_a_piece_runs_as_in_bun() {
	let dir = TempDir::new("db-migrate-multi");
	let migrations = dir.0.join("migrations");
	folder(
		&migrations,
		"20260101000000_first",
		"CREATE TABLE `a` (`id` integer); CREATE TABLE `b` (`id` integer);",
	);

	let db = Database::new(dir.0.join("app.db"));
	ok(db.migrate(migrations).await);
	let b = ok(db
		.read(|c| {
			Ok::<_, DbError>(
				c.prepare("SELECT 1 FROM sqlite_master WHERE name = 'b'")?
					.exists([])?,
			)
		})
		.await);
	assert!(!b);
}

#[tokio::test]
async fn foreign_key_violations_stop_the_boot() {
	let dir = TempDir::new("db-migrate-fk");
	let migrations = dir.0.join("migrations");
	folder(&migrations, "20260101000000_first", FIRST);
	folder(
		&migrations,
		"20260102000000_orphan",
		"INSERT INTO `b` (`id`, `aId`) VALUES (1, 42);",
	);

	let error = Database::new(dir.0.join("app.db"))
		.migrate(migrations)
		.await
		.err()
		.unwrap_or_else(|| panic!("migrated"));
	assert_eq!(
		error.to_string(),
		r#"Foreign key violations after migrating: [{"fkid":0,"parent":"a","rowid":1,"table":"b"}]"#
	);
}

#[tokio::test]
async fn refuses_old_layouts_and_old_tables() {
	let dir = TempDir::new("db-migrate-old");
	let migrations = dir.0.join("migrations");
	ok(std::fs::create_dir_all(migrations.join("meta")));
	ok(std::fs::write(migrations.join("meta/_journal.json"), "{}"));
	let db = Database::new(dir.0.join("app.db"));
	assert!(matches!(
		db.migrate(migrations.clone()).await,
		Err(DbError::Migration(MigrationError::OldJournal(_)))
	));

	ok(std::fs::remove_dir_all(migrations.join("meta")));
	folder(&migrations, "20260101000000_first", FIRST);
	ok(db
		.write(|c| {
			c.execute_batch(
				"CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)",
			)
			.map_err(DbError::from)
		})
		.await);
	assert!(matches!(
		db.migrate(migrations).await,
		Err(DbError::Migration(MigrationError::LegacyTable))
	));
}

#[test]
fn migrations_are_read_in_name_order_with_drizzles_hash() {
	let dir = TempDir::new("db-read");
	folder(&dir.0, "20260102000000_b", SECOND);
	folder(&dir.0, "20260101000000_a", FIRST);
	// Invalid UTF-8 reads as U+FFFD, and the hash is of that text, as `Buffer.toString` gives it
	let invalid = dir.0.join("20260103000000_c");
	ok(std::fs::create_dir_all(&invalid));
	ok(std::fs::write(
		invalid.join("migration.sql"),
		b"SELECT '\xff';",
	));

	let migrations = ok(migrate::read_migrations(&dir.0));
	let names: Vec<_> = migrations.iter().map(|m| m.name.as_str()).collect();
	assert_eq!(
		names,
		["20260101000000_a", "20260102000000_b", "20260103000000_c"]
	);
	assert_eq!(migrations[2].sql, "SELECT '\u{fffd}';");
	assert_eq!(
		migrations[2].hash,
		format!(
			"{:x}",
			sha2::Sha256::digest("SELECT '\u{fffd}';".as_bytes())
		)
	);
	assert_eq!(migrations[0].pieces().count(), 2);
}

#[test]
fn the_apps_migrations_have_one_statement_per_piece() {
	use rusqlite::fallible_iterator::FallibleIterator as _;

	let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../packages/app/src/db/migrations");
	let migrations = ok(migrate::read_migrations(&dir));
	assert!(migrations.len() >= 11);
	let connection = ok(Connection::open_in_memory());

	for migration in &migrations {
		for (index, piece) in migration.pieces().enumerate() {
			let mut batch = rusqlite::Batch::new(&connection, piece);
			let mut statement = ok(batch.next())
				.unwrap_or_else(|| panic!("{} piece {index} is empty", migration.name));
			ok(statement.raw_execute());
			drop(statement);
			// Anything after the first statement would be skipped by Bun (and by the engine)
			assert!(
				matches!(batch.next(), Ok(None)),
				"{} piece {index} has more than one statement",
				migration.name
			);
		}
	}
}
