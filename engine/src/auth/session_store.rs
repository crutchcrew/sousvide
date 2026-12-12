//! A [`SessionStore`] over the app's SQLite database (`SOUSVIDE_DATABASE_PATH`), for the routes the
//! engine serves itself.
//!
//! - **Through the shared layer.** Reads use the read-only connections of the engine's [`Database`],
//!   so a bug here can't write; the one write identity resolution needs (bumping an API token's
//!   `lastUsedAt` once an hour) goes through its single writer.
//! - **Fresh enough.** The app answers revocations from memory the moment they happen and caches
//!   users for five minutes. The engine caches each answer for [`CACHE_TTL`] (two seconds), so a
//!   sign-out or a deleted user takes effect here at most two seconds after Bun committed it.
//! - **Off the async threads.** A lookup that misses the cache reads SQLite, which blocks. Callers
//!   first resolve against [`Lookup::cached`]; only when that misses do they run the resolution again
//!   with [`Lookup::database`] inside `spawn_blocking`.
//!
//! The API routes (`crate::api`) skip the cache with [`Lookup::fresh`]: a JSON route reads the
//! database anyway, and its answers must follow Bun's writes at once.
//!
//! Errors (no database yet, a locked file) are reported through [`Lookup::failed`], and the caller
//! hands the request to Bun rather than guessing.

use std::cell::Cell;
use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use rusqlite::OptionalExtension as _;

use crate::auth::store::{ApiTokenRecord, Role, SessionStore, UserRecord};
use crate::db::{Database, DbError};

/// How long an answer read from the database is reused.
pub const CACHE_TTL: Duration = Duration::from_secs(2);

/// Entries kept per cache before it is cleared, so a flood of random ids can't grow it forever.
const CACHE_LIMIT: usize = 10_000;

struct Cache<V> {
	entries: Mutex<HashMap<String, (V, Instant)>>,
}

impl<V: Clone> Cache<V> {
	fn new() -> Self {
		Self {
			entries: Mutex::new(HashMap::new()),
		}
	}

	fn get(&self, key: &str) -> Option<V> {
		let entries = self.entries.lock().unwrap_or_else(PoisonError::into_inner);
		entries
			.get(key)
			.filter(|(_, at)| at.elapsed() < CACHE_TTL)
			.map(|(value, _)| value.clone())
	}

	fn put(&self, key: &str, value: V) {
		let mut entries = self.entries.lock().unwrap_or_else(PoisonError::into_inner);

		if entries.len() >= CACHE_LIMIT {
			entries.retain(|_, (_, at)| at.elapsed() < CACHE_TTL);

			if entries.len() >= CACHE_LIMIT {
				entries.clear();
			}
		}

		entries.insert(key.to_owned(), (value, Instant::now()));
	}
}

/// The app's database, with short-lived caches of what identity resolution reads.
pub struct SqliteSessionStore {
	database: Database,
	users: Cache<Option<UserRecord>>,
	revoked: Cache<bool>,
	tokens: Cache<Option<ApiTokenRecord>>,
}

impl std::fmt::Debug for SqliteSessionStore {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("SqliteSessionStore")
			.field("path", &self.database.path())
			.finish_non_exhaustive()
	}
}

impl SqliteSessionStore {
	#[must_use]
	pub fn new(database: Database) -> Self {
		Self {
			database,
			users: Cache::new(),
			revoked: Cache::new(),
			tokens: Cache::new(),
		}
	}

	fn read_user(&self, user_id: &str) -> Result<Option<UserRecord>, DbError> {
		self.database.read_blocking(|connection| {
			Ok(connection
				.prepare_cached("SELECT id, role FROM users WHERE id = ?1")?
				.query_row([user_id], |row| {
					let role: String = row.get(1)?;
					Ok(UserRecord {
						id: row.get(0)?,
						role: if role == "admin" {
							Role::Admin
						} else {
							Role::User
						},
					})
				})
				.optional()?)
		})
	}

	fn read_revoked(&self, session_id: &str) -> Result<bool, DbError> {
		self.database.read_blocking(|connection| {
			Ok(connection
				.prepare_cached("SELECT revokedAt IS NOT NULL FROM sessions WHERE id = ?1")?
				.query_row([session_id], |row| row.get::<_, bool>(0))
				.optional()?
				.unwrap_or(false))
		})
	}

	fn read_token(&self, hash: &str) -> Result<Option<ApiTokenRecord>, DbError> {
		self.database.read_blocking(|connection| {
			Ok(connection
				.prepare_cached(
					"SELECT id, userId, scopes, lastUsedAt, expiresAt, revokedAt IS NOT NULL FROM api_tokens WHERE hash = ?1",
				)?
				.query_row([hash], |row| {
					let scopes: String = row.get(2)?;
					Ok(ApiTokenRecord {
						id: row.get(0)?,
						user_id: row.get(1)?,
						scopes: serde_json::from_str(&scopes).unwrap_or_default(),
						last_used_at_ms: row.get(3)?,
						expires_at_ms: row.get(4)?,
						revoked: row.get(5)?,
					})
				})
				.optional()?)
		})
	}

	fn write_touch(&self, token_id: &str, now_ms: i64) -> Result<(), DbError> {
		self.database.write_blocking(|connection| {
			connection.execute(
				"UPDATE api_tokens SET lastUsedAt = ?1 WHERE id = ?2",
				rusqlite::params![now_ms, token_id],
			)?;
			Ok(())
		})
	}
}

/// One identity resolution's view of the store: cache only, or cache then database.
pub struct Lookup<'a> {
	store: &'a SqliteSessionStore,
	database: bool,
	/// Read the database even when the cache has an answer (and refresh the cache).
	fresh: bool,
	missed: Cell<bool>,
	failed: Cell<bool>,
}

impl<'a> Lookup<'a> {
	/// Answers from the cache only; a miss is recorded in [`missed`](Self::missed).
	#[must_use]
	pub fn cached(store: &'a SqliteSessionStore) -> Self {
		Self {
			store,
			database: false,
			fresh: false,
			missed: Cell::new(false),
			failed: Cell::new(false),
		}
	}

	/// Answers from the cache, else the database. Blocking.
	#[must_use]
	pub fn database(store: &'a SqliteSessionStore) -> Self {
		Self {
			database: true,
			..Self::cached(store)
		}
	}

	/// Answers from the database every time, as the app answers from its own memory the moment its
	/// writes commit: the API routes use it, so a sign-out or a role change Bun commits applies to
	/// their next request. Blocking.
	#[must_use]
	pub fn fresh(store: &'a SqliteSessionStore) -> Self {
		Self {
			database: true,
			fresh: true,
			..Self::cached(store)
		}
	}

	/// Whether a cache-only lookup needed the database.
	#[must_use]
	pub fn missed(&self) -> bool {
		self.missed.get()
	}

	/// Whether the database couldn't answer; the resolution is then unreliable.
	#[must_use]
	pub fn failed(&self) -> bool {
		self.failed.get()
	}

	fn answer<V: Clone + Default>(
		&self,
		cache: &Cache<V>,
		key: &str,
		read: impl FnOnce() -> Result<V, DbError>,
	) -> V {
		if !self.fresh
			&& let Some(value) = cache.get(key)
		{
			return value;
		}

		if !self.database {
			self.missed.set(true);
			return V::default();
		}

		match read() {
			Ok(value) => {
				cache.put(key, value.clone());
				value
			}
			Err(error) => {
				eprintln!("[engine] session store: {error}");
				self.failed.set(true);
				V::default()
			}
		}
	}
}

impl SessionStore for Lookup<'_> {
	fn load_user(&self, user_id: &str) -> Option<UserRecord> {
		self.answer(&self.store.users, user_id, || self.store.read_user(user_id))
	}

	fn is_session_revoked(&self, session_id: &str) -> bool {
		self.answer(&self.store.revoked, session_id, || {
			self.store.read_revoked(session_id)
		})
	}

	fn api_token(&self, hash: &str) -> Option<ApiTokenRecord> {
		self.answer(&self.store.tokens, hash, || self.store.read_token(hash))
	}

	fn touch_api_token(&self, token_id: &str, now_ms: i64) {
		if !self.database {
			self.missed.set(true);
			return;
		}

		if let Err(error) = self.store.write_touch(token_id, now_ms) {
			eprintln!("[engine] session store: {error}");
		}

		// The cached row would read as an hour old again; let the next lookup see the new time
		self.store
			.tokens
			.entries
			.lock()
			.unwrap_or_else(PoisonError::into_inner)
			.retain(|_, (token, _)| token.as_ref().is_none_or(|token| token.id != token_id));
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	use std::path::PathBuf;

	use rusqlite::Connection;

	fn database() -> (PathBuf, SqliteSessionStore) {
		static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
		let path = std::env::temp_dir().join(format!(
			"sousvide-engine-store-{}-{}-{}.db",
			std::process::id(),
			crate::unix_ms(),
			NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
		));
		let connection = Connection::open(&path).unwrap_or_else(|e| panic!("{e}"));
		connection
			.execute_batch(
				"PRAGMA journal_mode = WAL;
				CREATE TABLE users (id text PRIMARY KEY, username text NOT NULL, role text NOT NULL DEFAULT 'user');
				CREATE TABLE sessions (id text PRIMARY KEY, userId text NOT NULL, expiresAt integer NOT NULL, revokedAt integer);
				CREATE TABLE api_tokens (id text PRIMARY KEY, userId text NOT NULL, hash text NOT NULL, scopes text NOT NULL, lastUsedAt integer NOT NULL, expiresAt integer, revokedAt integer);
				INSERT INTO users VALUES ('u1', 'alice', 'admin');
				INSERT INTO sessions VALUES ('s1', 'u1', 0, NULL), ('s2', 'u1', 0, 5);
				INSERT INTO api_tokens VALUES ('t1', 'u1', 'h1', '[\"read\"]', 7, NULL, NULL);",
			)
			.unwrap_or_else(|e| panic!("{e}"));
		let store = SqliteSessionStore::new(Database::new(path.clone()));
		(path, store)
	}

	#[test]
	fn reads_users_sessions_and_tokens() {
		let (path, store) = database();
		let lookup = Lookup::database(&store);

		assert_eq!(
			lookup.load_user("u1"),
			Some(UserRecord {
				id: "u1".to_owned(),
				role: Role::Admin
			})
		);
		assert_eq!(lookup.load_user("nobody"), None);
		assert!(!lookup.is_session_revoked("s1"));
		assert!(lookup.is_session_revoked("s2"));
		assert!(!lookup.is_session_revoked("gone"));
		let token = lookup.api_token("h1").unwrap_or_else(|| panic!("token"));
		assert_eq!(token.scopes, ["read"]);
		assert_eq!(token.last_used_at_ms, 7);
		lookup.touch_api_token("t1", 99);
		assert_eq!(lookup.api_token("h1").map(|t| t.last_used_at_ms), Some(99));
		assert!(!lookup.failed());
		let _ = std::fs::remove_file(path);
	}

	#[test]
	fn a_cache_only_lookup_reports_misses_and_then_hits() {
		let (path, store) = database();
		let cold = Lookup::cached(&store);
		assert_eq!(cold.load_user("u1"), None);
		assert!(cold.missed());

		let _ = Lookup::database(&store).load_user("u1");
		let warm = Lookup::cached(&store);
		assert!(warm.load_user("u1").is_some());
		assert!(!warm.missed());
		let _ = std::fs::remove_file(path);
	}

	#[test]
	fn a_fresh_lookup_sees_a_revocation_the_cache_still_hides() {
		let (path, store) = database();
		assert!(!Lookup::database(&store).is_session_revoked("s1"));

		let connection = Connection::open(&path).unwrap_or_else(|e| panic!("{e}"));
		connection
			.execute("UPDATE sessions SET revokedAt = 1 WHERE id = 's1'", [])
			.unwrap_or_else(|e| panic!("{e}"));

		assert!(!Lookup::database(&store).is_session_revoked("s1"));
		assert!(Lookup::fresh(&store).is_session_revoked("s1"));
		// And the cache now holds the fresh answer
		assert!(Lookup::cached(&store).is_session_revoked("s1"));
		let _ = std::fs::remove_file(path);
	}

	#[test]
	fn a_missing_database_fails_the_lookup() {
		let store = SqliteSessionStore::new(Database::new(
			std::env::temp_dir().join("sousvide-engine-no-such.db"),
		));
		let lookup = Lookup::database(&store);
		assert_eq!(lookup.load_user("u1"), None);
		assert!(lookup.failed());
	}
}
