//! The engine's access to the app's SQLite database (`SOUSVIDE_DATABASE_PATH`): one writer
//! connection, a small pool of read-only connections, and the drizzle-compatible migrator
//! ([`migrate`]).
//!
//! # Using it
//!
//! Everything goes through one cheap, cloneable handle, [`Database`]. The engine's binary builds it
//! once at boot and hands clones to every feature (images, media, the jobs to come):
//!
//! ```no_run
//! # async fn example(db: sousvide_engine::db::Database) -> Result<(), sousvide_engine::db::DbError> {
//! use rusqlite::OptionalExtension as _;
//! use sousvide_engine::db::DbError;
//!
//! // A read, on a pooled read-only connection, on the blocking pool
//! let role: Option<String> = db
//!     .read(|connection| {
//!         connection
//!             .prepare_cached("SELECT role FROM users WHERE id = ?1")?
//!             .query_row(["u1"], |row| row.get(0))
//!             .optional()
//!             .map_err(DbError::from)
//!     })
//!     .await?;
//!
//! // A write in one `BEGIN IMMEDIATE` transaction on the writer connection
//! let deleted = db
//!     .transaction(|tx| Ok::<_, DbError>(tx.execute("DELETE FROM sessions WHERE expiresAt < ?1", [0])?))
//!     .await?;
//! # let _ = (role, deleted);
//! # Ok(())
//! # }
//! ```
//!
//! - [`Database::read`] / [`Database::write`] / [`Database::transaction`] are async: the closure runs
//!   on tokio's blocking pool (`spawn_blocking`), so a slow disk or a lock wait never stalls the async
//!   threads. Code that is already on a blocking thread uses [`Database::read_blocking`] and
//!   [`Database::write_blocking`].
//! - The closure's error type is yours, as long as it converts from [`DbError`] (which itself
//!   converts from `rusqlite::Error`, so `?` works on rusqlite calls inside a closure returning
//!   `Result<_, DbError>`).
//! - Readers are opened `SQLITE_OPEN_READ_ONLY` with `PRAGMA query_only`: a write on one fails. Every
//!   write goes through the single writer, so the engine's writes are serialized among themselves
//!   and never wait on each other inside SQLite.
//! - **A connection that saw an error is closed, never reused**, and one whose closure left a
//!   transaction open is rolled back first (or closed). The next call opens a fresh one, so a
//!   half-finished statement or transaction can't leak into an unrelated caller.
//!
//! # Connections
//!
//! Both kinds get the app's settings (`packages/app/src/server/db/index.ts`): `busy_timeout` 5000.
//! The writer also sets `journal_mode = WAL`, `synchronous = NORMAL` and `foreign_keys = ON` (the
//! migrator turns foreign keys off while it runs, as the app does). Connections open lazily, on first
//! use: building a [`Database`] touches nothing, and a read of a database that doesn't exist yet
//! fails with [`DbError::Open`] instead of creating it.
//!
//! # Two processes, one file
//!
//! Bun and the engine both keep connections to the same file. That is what WAL is for:
//!
//! - Readers in either process never block, and are never blocked by, a writer.
//! - Writers take SQLite's single write lock in turn. Both sides set `busy_timeout = 5000`, so a write
//!   that finds the lock taken waits (up to 5 s) instead of failing with `SQLITE_BUSY`.
//! - A read-then-write transaction started with a plain `BEGIN` can still fail at once with
//!   `SQLITE_BUSY` (the snapshot it read is stale once another process committed, and waiting can't
//!   fix that). [`Database::transaction`] therefore always uses `BEGIN IMMEDIATE`, which takes the
//!   write lock up front, waiting under the busy timeout.
//! - **Checkpoints and shutdown.** With the `migrations` feature the engine owns the file: it migrates
//!   it before Bun starts, and at shutdown, after Bun has exited (Bun only closes its connection
//!   then), it runs `PRAGMA wal_checkpoint(TRUNCATE)` and closes last ([`Database::close`]), so the
//!   WAL is folded back and removed. Without the feature, Bun migrates and checkpoints as before.
//!
//! `engine/tests/sqlite.rs` checks this against a real second process (Bun) writing the same file.

pub mod migrate;
mod settings;

use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use rusqlite::{Connection, OpenFlags, Transaction, TransactionBehavior};

pub use self::migrate::{MigrationError, MigrationReport};
pub use self::settings::DbSettings;

/// `PRAGMA busy_timeout`: how long a statement waits for a lock another connection holds.
pub const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// Idle read-only connections kept open by default.
pub const DEFAULT_READERS: usize = 4;

/// Why a database call failed.
#[derive(Debug)]
pub enum DbError {
	/// The file couldn't be opened: it doesn't exist yet (readers never create it), its directory is
	/// missing, or it isn't a database.
	Open {
		path: PathBuf,
		source: rusqlite::Error,
	},
	/// A statement failed.
	Sqlite(rusqlite::Error),
	/// Migrating failed; nothing was applied.
	Migration(MigrationError),
	/// [`Database::close`] ran; the handle no longer opens connections.
	Closed,
	/// The blocking task didn't finish (it panicked, or the runtime is shutting down).
	Task(String),
	/// An error of the caller's own, raised inside a closure.
	Other(String),
}

impl DbError {
	/// SQLite's error code, when there is one.
	#[must_use]
	pub fn code(&self) -> Option<rusqlite::ErrorCode> {
		match self {
			Self::Open { source, .. } | Self::Sqlite(source) => source.sqlite_error_code(),
			Self::Migration(error) => error
				.sqlite_error()
				.and_then(rusqlite::Error::sqlite_error_code),
			_ => None,
		}
	}

	/// `SQLITE_BUSY` or `SQLITE_LOCKED`: another connection held the lock past the busy timeout.
	#[must_use]
	pub fn is_busy(&self) -> bool {
		matches!(
			self.code(),
			Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
		)
	}

	/// A `UNIQUE`, `NOT NULL`, `CHECK` or foreign-key constraint failed.
	#[must_use]
	pub fn is_constraint(&self) -> bool {
		self.code() == Some(rusqlite::ErrorCode::ConstraintViolation)
	}
}

impl fmt::Display for DbError {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		match self {
			Self::Open { path, source } => write!(f, "cannot open {}: {source}", path.display()),
			Self::Sqlite(error) => write!(f, "{error}"),
			Self::Migration(error) => write!(f, "{error}"),
			Self::Closed => f.write_str("the database is closed"),
			Self::Task(error) => write!(f, "the database task failed: {error}"),
			Self::Other(error) => f.write_str(error),
		}
	}
}

impl std::error::Error for DbError {
	fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
		match self {
			Self::Open { source, .. } | Self::Sqlite(source) => Some(source),
			Self::Migration(error) => Some(error),
			_ => None,
		}
	}
}

impl From<rusqlite::Error> for DbError {
	fn from(error: rusqlite::Error) -> Self {
		Self::Sqlite(error)
	}
}

impl From<MigrationError> for DbError {
	fn from(error: MigrationError) -> Self {
		Self::Migration(error)
	}
}

/// The sizes `sousvide_sqlite_bytes` and `sousvide_sqlite_wal_bytes` report.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct FileSizes {
	/// The database file; 0 when it doesn't exist (as Bun's `file(path).size` reads it).
	pub database: u64,
	/// `<database>-wal`; 0 when there is none.
	pub wal: u64,
}

/// The writer's slot: opened on first use, emptied after an error, sealed by [`Database::close`].
#[derive(Debug, Default)]
struct WriterSlot {
	connection: Option<Connection>,
}

#[derive(Debug)]
struct Inner {
	path: PathBuf,
	readers: usize,
	idle: Mutex<Vec<Connection>>,
	writer: Mutex<WriterSlot>,
	closed: AtomicBool,
}

/// The app's database. Clone it freely: clones share the connections.
#[derive(Debug, Clone)]
pub struct Database {
	inner: Arc<Inner>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
	// A poisoned lock only means a closure panicked; the pool itself is still consistent
	mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Database {
	/// A handle on the database at `path`, keeping up to [`DEFAULT_READERS`] idle readers. Opens
	/// nothing yet.
	#[must_use]
	pub fn new(path: impl Into<PathBuf>) -> Self {
		Self::with_readers(path, DEFAULT_READERS)
	}

	/// [`new`](Self::new) with `readers` idle read-only connections kept (at least one). More are
	/// opened while that many are busy, and closed again after use.
	#[must_use]
	pub fn with_readers(path: impl Into<PathBuf>, readers: usize) -> Self {
		Self {
			inner: Arc::new(Inner {
				path: path.into(),
				readers: readers.max(1),
				idle: Mutex::new(Vec::new()),
				writer: Mutex::new(WriterSlot::default()),
				closed: AtomicBool::new(false),
			}),
		}
	}

	/// The database file.
	#[must_use]
	pub fn path(&self) -> &Path {
		&self.inner.path
	}

	fn check_open(&self) -> Result<(), DbError> {
		if self.inner.closed.load(Ordering::Acquire) {
			Err(DbError::Closed)
		} else {
			Ok(())
		}
	}

	fn open_error(&self, source: rusqlite::Error) -> DbError {
		DbError::Open {
			path: self.inner.path.clone(),
			source,
		}
	}

	fn open_reader(&self) -> Result<Connection, DbError> {
		let connection = Connection::open_with_flags(
			&self.inner.path,
			OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
		)
		.map_err(|error| self.open_error(error))?;
		connection.busy_timeout(BUSY_TIMEOUT)?;
		connection.pragma_update(None, "query_only", true)?;
		Ok(connection)
	}

	fn open_writer(&self) -> Result<Connection, DbError> {
		let connection = Connection::open_with_flags(
			&self.inner.path,
			OpenFlags::SQLITE_OPEN_READ_WRITE
				| OpenFlags::SQLITE_OPEN_CREATE
				| OpenFlags::SQLITE_OPEN_NO_MUTEX,
		)
		.map_err(|error| self.open_error(error))?;
		// The order and values of `db/index.ts`
		connection.busy_timeout(BUSY_TIMEOUT)?;
		connection.pragma_update(None, "journal_mode", "WAL")?;
		connection.pragma_update(None, "synchronous", "NORMAL")?;
		connection.pragma_update(None, "foreign_keys", true)?;
		Ok(connection)
	}

	/// Runs `read` on a pooled read-only connection, on the calling thread. Only call it from a
	/// blocking context (inside `spawn_blocking`, a dedicated thread or a test); async code uses
	/// [`read`](Self::read).
	pub fn read_blocking<T, E>(
		&self,
		read: impl FnOnce(&Connection) -> Result<T, E>,
	) -> Result<T, E>
	where
		E: From<DbError>,
	{
		self.check_open()?;
		let pooled = lock(&self.inner.idle).pop();
		let connection = match pooled {
			Some(connection) => connection,
			None => self.open_reader()?,
		};
		let result = read(&connection);

		// A connection that failed, or that a closure left inside a transaction, isn't reused
		if result.is_ok()
			&& connection.is_autocommit()
			&& !self.inner.closed.load(Ordering::Acquire)
		{
			let mut idle = lock(&self.inner.idle);

			if idle.len() < self.inner.readers {
				idle.push(connection);
			}
		}

		result
	}

	/// Runs `write` on the writer connection, on the calling thread. Only call it from a blocking
	/// context; async code uses [`write`](Self::write). Calls are serialized: a second one waits for
	/// the first to finish.
	pub fn write_blocking<T, E>(
		&self,
		write: impl FnOnce(&mut Connection) -> Result<T, E>,
	) -> Result<T, E>
	where
		E: From<DbError>,
	{
		let mut slot = lock(&self.inner.writer);
		self.check_open()?;

		let mut connection = match slot.connection.take() {
			Some(connection) => connection,
			None => self.open_writer()?,
		};
		let result = write(&mut connection);

		if result.is_ok() && !connection.is_autocommit() {
			// The closure left a transaction open: never let it reach the next caller
			eprintln!("[db] a write left a transaction open; rolling it back");
			let _ = connection.execute_batch("ROLLBACK");
		}

		if result.is_ok() && connection.is_autocommit() {
			slot.connection = Some(connection);
		}

		result
	}

	/// Runs `read` on a pooled read-only connection on the blocking pool.
	///
	/// # Errors
	///
	/// [`DbError::Open`] when the file can't be opened, the closure's own error, or
	/// [`DbError::Task`] when the blocking task didn't finish.
	pub async fn read<T, E>(
		&self,
		read: impl FnOnce(&Connection) -> Result<T, E> + Send + 'static,
	) -> Result<T, E>
	where
		T: Send + 'static,
		E: From<DbError> + Send + 'static,
	{
		let database = self.clone();

		tokio::task::spawn_blocking(move || database.read_blocking(read))
			.await
			.map_err(|error| E::from(DbError::Task(error.to_string())))?
	}

	/// Runs `write` on the writer connection on the blocking pool. For more than one statement, use
	/// [`transaction`](Self::transaction).
	///
	/// # Errors
	///
	/// As [`read`](Self::read).
	pub async fn write<T, E>(
		&self,
		write: impl FnOnce(&mut Connection) -> Result<T, E> + Send + 'static,
	) -> Result<T, E>
	where
		T: Send + 'static,
		E: From<DbError> + Send + 'static,
	{
		let database = self.clone();

		tokio::task::spawn_blocking(move || database.write_blocking(write))
			.await
			.map_err(|error| E::from(DbError::Task(error.to_string())))?
	}

	/// Runs `work` in a `BEGIN IMMEDIATE` transaction on the writer: committed when it returns `Ok`,
	/// rolled back when it returns `Err` (or panics).
	///
	/// # Errors
	///
	/// As [`read`](Self::read), plus the commit's own error.
	pub async fn transaction<T, E>(
		&self,
		work: impl FnOnce(&Transaction<'_>) -> Result<T, E> + Send + 'static,
	) -> Result<T, E>
	where
		T: Send + 'static,
		E: From<DbError> + Send + 'static,
	{
		self.write(move |connection| {
			let transaction = connection
				.transaction_with_behavior(TransactionBehavior::Immediate)
				.map_err(|error| E::from(DbError::from(error)))?;
			let value = work(&transaction)?;
			transaction
				.commit()
				.map_err(|error| E::from(DbError::from(error)))?;
			Ok(value)
		})
		.await
	}

	/// Applies the migrations in `dir` that the database doesn't have yet, exactly as the app's
	/// drizzle migrator would (see [`migrate`]), then turns foreign keys on. Creates the database
	/// file when there is none.
	///
	/// # Errors
	///
	/// [`DbError::Migration`] when a migration can't be read or applied (nothing is applied then), or
	/// when foreign keys are violated afterwards.
	pub async fn migrate(&self, dir: PathBuf) -> Result<MigrationReport, DbError> {
		self.write(move |connection| {
			let migrations = migrate::read_migrations(&dir)?;
			Ok(migrate::run(connection, &migrations, crate::unix_ms)?)
		})
		.await
	}

	/// The database and WAL file sizes, for `/metrics`.
	pub async fn file_sizes(&self) -> FileSizes {
		let size = |path: PathBuf| async move {
			tokio::fs::metadata(path)
				.await
				.map_or(0, |metadata| metadata.len())
		};
		let mut wal = self.inner.path.clone().into_os_string();
		wal.push("-wal");

		FileSizes {
			database: size(self.inner.path.clone()).await,
			wal: size(PathBuf::from(wal)).await,
		}
	}

	/// Closes every connection; later calls fail with [`DbError::Closed`]. With `checkpoint`, first
	/// runs `PRAGMA wal_checkpoint(TRUNCATE)` on the writer (opening it if needed), which is what the
	/// engine does at shutdown when it owns the database, after Bun has exited. Closing the last
	/// connection to the file also removes the WAL.
	///
	/// # Errors
	///
	/// When the checkpoint failed or couldn't finish (another connection was still reading); the
	/// connections are closed all the same.
	pub async fn close(&self, checkpoint: bool) -> Result<(), DbError> {
		let database = self.clone();

		tokio::task::spawn_blocking(move || database.close_blocking(checkpoint))
			.await
			.map_err(|error| DbError::Task(error.to_string()))?
	}

	fn close_blocking(&self, checkpoint: bool) -> Result<(), DbError> {
		let mut slot = lock(&self.inner.writer);

		if self.inner.closed.swap(true, Ordering::AcqRel) {
			return Ok(());
		}

		lock(&self.inner.idle).clear();

		let mut outcome = Ok(());

		if checkpoint {
			let connection = match slot.connection.take() {
				Some(connection) => Ok(connection),
				None => self.open_writer(),
			};

			outcome = connection.and_then(|connection| {
				// (busy, log frames, checkpointed frames); busy = 1 means a reader kept it from finishing
				let (busy, log, done): (i64, i64, i64) = connection.query_row(
					"PRAGMA wal_checkpoint(TRUNCATE)",
					[],
					|row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
				)?;
				drop(connection);

				if busy == 0 {
					Ok(())
				} else {
					Err(DbError::Other(format!(
						"the checkpoint could not finish ({done} of {log} frames): another connection is still reading"
					)))
				}
			});
		}

		slot.connection = None;
		outcome
	}
}

#[cfg(test)]
mod tests;
