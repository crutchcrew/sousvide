//! The engine's jobs against the app's:
//!
//! - `session-sweep` deletes exactly the rows the app's `sweepSessions` and `sweepApiTokens` deleted
//!   (`fixtures/session-sweep.json`, written by those functions);
//! - a backup the `db-maintenance` job published opens with the app's own database module under Bun
//!   (which runs the startup foreign-key check and refuses a damaged copy), and holds the data;
//! - its WAL checkpoint never makes another process's writer wait.
//!
//! The Bun test needs `bun` and `bun install` at the repository root; without them it prints why and
//! passes.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use sousvide_engine::db::{Database, DbError};
use sousvide_engine::jobs::{Stopping, backup, db_maintenance, session_sweep};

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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionRow {
	id: String,
	client: String,
	expires_at: i64,
	created_at: i64,
	last_used_at: Option<i64>,
	revoked_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApiTokenRow {
	id: String,
	created_at: i64,
	last_used_at: i64,
	expires_at: Option<i64>,
	revoked_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Expected {
	sessions_removed: u64,
	api_tokens_removed: u64,
	sessions: Vec<String>,
	refresh_tokens: Vec<String>,
	api_tokens: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SweepFixture {
	now: u64,
	sessions: Vec<SessionRow>,
	api_tokens: Vec<ApiTokenRow>,
	expected: Expected,
}

fn ids(connection: &Connection, table: &str, column: &str) -> Vec<String> {
	let mut statement =
		ok(connection.prepare(&format!("SELECT {column} FROM {table} ORDER BY {column}")));
	ok(statement
		.query_map([], |row| row.get(0))
		.and_then(Iterator::collect))
}

#[tokio::test]
async fn session_sweep_deletes_what_the_app_deletes() {
	let fixture: SweepFixture = ok(serde_json::from_str(include_str!(
		"fixtures/session-sweep.json"
	)));
	let dir = TempDir::new("sweep");
	let db = Database::new(dir.0.join("sousvide.db"));
	ok(db.migrate(migrations()).await);

	let SweepFixture {
		now,
		sessions,
		api_tokens,
		expected,
	} = fixture;

	ok(db
		.transaction(move |tx| {
			tx.execute_batch(
				"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt)
				VALUES ('u1', 'sweeper', 'x', 0, 0), ('u2', 'other', 'x', 0, 0)",
			)?;

			for row in &sessions {
				tx.execute(
					"INSERT INTO sessions (id, userId, expiresAt, createdAt, lastUsedAt, revokedAt, client)
					VALUES (?1, 'u1', ?2, ?3, ?4, ?5, ?6)",
					rusqlite::params![
						row.id,
						row.expires_at,
						row.created_at,
						row.last_used_at,
						row.revoked_at,
						row.client
					],
				)?;
				tx.execute(
					"INSERT INTO refresh_tokens (hash, sessionId, createdAt) VALUES (?1, ?2, ?3)",
					rusqlite::params![format!("refresh-{}", row.id), row.id, row.created_at],
				)?;
			}

			for (index, row) in api_tokens.iter().enumerate() {
				tx.execute(
					"INSERT INTO api_tokens (id, userId, hash, scopes, label, createdAt, lastUsedAt, expiresAt, revokedAt)
					VALUES (?1, ?2, ?3, '[]', 'label', ?4, ?5, ?6, ?7)",
					rusqlite::params![
						row.id,
						if index % 2 == 0 { "u1" } else { "u2" },
						format!("hash-{}", row.id),
						row.created_at,
						row.last_used_at,
						row.expires_at,
						row.revoked_at
					],
				)?;
			}

			Ok::<_, DbError>(())
		})
		.await);

	let report = ok(session_sweep::run(&db, now).await);

	assert_eq!(
		report.count,
		expected.sessions_removed + expected.api_tokens_removed
	);
	assert_eq!(
		report.details,
		vec![
			("sessions", expected.sessions_removed.to_string()),
			("apiTokens", expected.api_tokens_removed.to_string()),
		]
	);

	let connection = ok(Connection::open_with_flags(
		db.path(),
		OpenFlags::SQLITE_OPEN_READ_ONLY,
	));
	assert_eq!(ids(&connection, "sessions", "id"), expected.sessions);
	assert_eq!(
		ids(&connection, "refresh_tokens", "hash"),
		expected.refresh_tokens
	);
	assert_eq!(ids(&connection, "api_tokens", "id"), expected.api_tokens);

	// Nothing left to sweep
	assert_eq!(ok(session_sweep::run(&db, now).await).count, 0);
	drop(connection);
	ok(db.close(true).await);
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
			"skipped: needs `bun` on PATH and `bun install` at the repository root to open the backup with the app"
		);
	}

	found
}

/// Opens `database` with the app's `db/index.ts` (migrations, then the foreign-key check it refuses
/// to start without), as a restore would.
fn app_opens(database: &Path) -> std::process::Output {
	ok(Command::new("bun")
		.arg(repo().join("engine/tests/fixtures/migrate-ts.ts"))
		.current_dir(repo())
		.env("SOUSVIDE_DATABASE_PATH", database)
		.env("SOUSVIDE_MIGRATIONS_PATH", migrations())
		.env_remove("SOUSVIDE_ENGINE_OWNS")
		.env_remove("NODE_ENV")
		.output())
}

#[tokio::test]
async fn a_published_backup_restores_with_the_app() {
	if !bun_available() {
		return;
	}

	let dir = TempDir::new("restore");
	let db = Database::new(dir.0.join("sousvide.db"));
	ok(db.migrate(migrations()).await);
	ok(db
		.transaction(|tx| {
			tx.execute_batch(
				"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES ('u1', 'restored', 'x', 0, 0);
				INSERT INTO playlists (id, userId, kind, title, createdAt, updatedAt) VALUES ('p1', 'u1', 'later', 'Watch later', 0, 0);",
			)?;
			Ok::<_, DbError>(())
		})
		.await);

	let backups = dir.0.join("backups");
	let report =
		ok(db_maintenance::run(&db, &backups, 1_790_433_000_000, &Stopping::never()).await);
	assert_eq!(report.details[1], ("pruned", "0".to_owned()));
	let published = backups.join("sousvide-2026-09-26T14-30-00.db");

	// The operator's restore: copy the file into place, start the app
	let restored = dir.0.join("restored/sousvide.db");
	ok(std::fs::create_dir_all(restored.parent().unwrap_or(&dir.0)));
	ok(std::fs::copy(&published, &restored));
	let output = app_opens(&restored);
	assert!(
		output.status.success(),
		"the app refused the restored backup: {}{}",
		String::from_utf8_lossy(&output.stdout),
		String::from_utf8_lossy(&output.stderr)
	);

	let connection = ok(Connection::open_with_flags(
		&restored,
		OpenFlags::SQLITE_OPEN_READ_ONLY,
	));
	let title: String = ok(connection.query_row(
		"SELECT title FROM playlists WHERE userId = 'u1'",
		[],
		|row| row.get(0),
	));
	assert_eq!(title, "Watch later");

	// The control: the same damage the job refuses to publish also stops the app (audit 04)
	ok(db
		.write(|connection| {
			connection.execute_batch(
				"PRAGMA foreign_keys = OFF; DELETE FROM users WHERE id = 'u1'; PRAGMA foreign_keys = ON;",
			)?;
			Ok::<_, DbError>(())
		})
		.await);
	let damaged = dir.0.join("damaged.db");
	ok(db
		.write(move |connection| {
			connection.execute("VACUUM INTO ?1", [damaged.to_string_lossy()])?;
			Ok::<_, DbError>(())
		})
		.await);
	assert!(!app_opens(&dir.0.join("damaged.db")).status.success());

	let refused = backup::run(&db, &backups, 1_790_519_400_000, &Stopping::never()).await;
	assert!(refused.is_err());
	ok(db.close(true).await);
}

/// The maintenance checkpoint never holds the write lock while it waits: with another process's
/// reader pinned on an old snapshot (so a `TRUNCATE` can't finish), a writer in another process
/// keeps writing without waiting out its busy timeout, and the job doesn't wait one out either.
#[tokio::test]
async fn the_maintenance_checkpoint_never_blocks_another_process_writing() {
	let dir = TempDir::new("checkpoint");
	let path = dir.0.join("sousvide.db");
	let db = Database::new(&path);
	ok(db.migrate(migrations()).await);

	let insert = |connection: &Connection, id: &str| {
		connection.execute(
			"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES (?1, ?1, 'x', 0, 0)",
			[id],
		)
	};

	// Another process's reader, pinned on the snapshot it took
	let reader = ok(Connection::open(&path));
	ok(reader.execute_batch("BEGIN"));
	let _: i64 = ok(reader.query_row("SELECT count(*) FROM users", [], |row| row.get(0)));

	// Frames newer than its snapshot, which no checkpoint may reset while it reads
	let writer = ok(Connection::open(&path));
	ok(writer.busy_timeout(Duration::from_secs(5)));
	ok(insert(&writer, "before"));

	let stop = Arc::new(AtomicBool::new(false));
	let other_process = {
		let stop = Arc::clone(&stop);
		std::thread::spawn(move || {
			let mut slowest = Duration::ZERO;
			let mut written = 0_u32;

			while !stop.load(Ordering::Relaxed) {
				let started = Instant::now();
				ok(insert(&writer, &format!("w{written}")));
				slowest = slowest.max(started.elapsed());
				written += 1;
				std::thread::sleep(Duration::from_millis(5));
			}

			(written, slowest)
		})
	};

	let started = Instant::now();
	let report = db_maintenance::run(
		&db,
		&dir.0.join("backups"),
		1_790_433_000_000,
		&Stopping::never(),
	)
	.await;
	let took = started.elapsed();
	stop.store(true, Ordering::Relaxed);
	let (written, slowest) = other_process
		.join()
		.unwrap_or_else(|_| panic!("the writer panicked"));
	ok(reader.execute_batch("COMMIT"));

	ok(report);
	assert!(written > 0, "the writer never wrote");
	assert!(
		slowest < Duration::from_secs(1),
		"a write waited {slowest:?} for the checkpoint"
	);
	assert!(took < Duration::from_secs(3), "the job took {took:?}");
}
