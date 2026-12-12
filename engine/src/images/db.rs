//! The database reads the image routes make, through the engine's shared [`Database`] (read-only
//! connections from its pool, on the blocking pool).
//!
//! - **Avatars** live in `user_avatars` (`large` and `small` WebP blobs, keyed by `userId` and
//!   checked against `etag`), written by Bun when a user uploads or imports one (`server/avatar.ts`).
//! - **Identity** on a private instance needs the session reads in [`crate::auth::store`]: whether a
//!   session was revoked and whether its user still exists.
//!
//! Session answers are cached for [`SESSION_TTL`], inside the "a few seconds" of lag that
//! `auth/store.rs` allows for a revocation, so a signed-in request costs no database read most of
//! the time. Identity resolution itself is synchronous ([`SessionStore`]): [`SessionReads`] answers
//! from the cache and records what it lacked, the caller fetches that on the blocking pool, and
//! resolves again.

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use bytes::Bytes;
use rusqlite::OptionalExtension as _;

use crate::auth::store::{ApiTokenRecord, Role, SessionStore, UserRecord};
pub use crate::db::{Database, DbError};

/// How long a session or user answer is reused.
pub const SESSION_TTL: Duration = Duration::from_secs(2);

/// Cached answers kept before the cache starts over.
const SESSION_CACHE_CAP: usize = 10_000;

/// Which stored avatar size.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AvatarSize {
	/// 256 px.
	Large,
	/// 64 px (`?s=64`).
	Small,
}

/// `getAvatarImage`: the stored WebP, or `None` when the user has no avatar with that etag.
///
/// # Errors
///
/// When the database can't be read.
pub async fn avatar(
	database: &Database,
	user_id: &str,
	etag: &str,
	size: AvatarSize,
) -> Result<Option<Bytes>, DbError> {
	let (user_id, etag) = (user_id.to_owned(), etag.to_owned());
	let sql = match size {
		AvatarSize::Large => "SELECT large FROM user_avatars WHERE userId = ?1 AND etag = ?2",
		AvatarSize::Small => "SELECT small FROM user_avatars WHERE userId = ?1 AND etag = ?2",
	};

	database
		.read(move |connection| {
			let image = connection
				.prepare_cached(sql)?
				.query_row((&user_id, &etag), |row| row.get::<_, Vec<u8>>(0))
				.optional()?;
			Ok(image.map(Bytes::from))
		})
		.await
}

/// Answers what `needs` asks for.
async fn sessions(database: &Database, needs: Vec<Need>) -> Result<Vec<Answer>, DbError> {
	database
		.read(move |connection| {
			let mut answers = Vec::with_capacity(needs.len());

			for need in needs {
				answers.push(match need {
					Need::User(id) => {
						let role = connection
							.prepare_cached("SELECT role FROM users WHERE id = ?1")?
							.query_row([&id], |row| row.get::<_, String>(0))
							.optional()?;
						let user = role.map(|role| UserRecord {
							id: id.clone(),
							role: if role == "admin" {
								Role::Admin
							} else {
								Role::User
							},
						});
						Answer::User(id, user)
					}
					Need::Session(id) => {
						let revoked = connection
							.prepare_cached(
								"SELECT revokedAt IS NOT NULL FROM sessions WHERE id = ?1",
							)?
							.query_row([&id], |row| row.get::<_, bool>(0))
							.optional()?
							// A session row that no longer exists is not revoked (see `SessionStore`).
							.unwrap_or(false);
						Answer::Session(id, revoked)
					}
				});
			}

			Ok(answers)
		})
		.await
}

/// A read identity resolution needed and the cache didn't have.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Need {
	User(String),
	Session(String),
}

enum Answer {
	User(String, Option<UserRecord>),
	Session(String, bool),
}

#[derive(Debug, Default)]
struct SessionState {
	users: HashMap<String, (Option<UserRecord>, Instant)>,
	revoked: HashMap<String, (bool, Instant)>,
}

/// Recent answers to the session reads.
#[derive(Debug, Default)]
pub struct SessionCache {
	state: Mutex<SessionState>,
}

impl SessionCache {
	#[must_use]
	pub fn new() -> Self {
		Self::default()
	}

	fn with<T>(&self, f: impl FnOnce(&mut SessionState) -> T) -> T {
		f(&mut self.state.lock().unwrap_or_else(PoisonError::into_inner))
	}

	fn store(&self, answers: Vec<Answer>, now: Instant) {
		self.with(|state| {
			if state.users.len() + state.revoked.len() > SESSION_CACHE_CAP {
				state.users.clear();
				state.revoked.clear();
			}

			for answer in answers {
				match answer {
					Answer::User(id, user) => {
						state.users.insert(id, (user, now));
					}
					Answer::Session(id, revoked) => {
						state.revoked.insert(id, (revoked, now));
					}
				}
			}
		});
	}

	/// Fetches what a pass lacked from `database` and keeps it.
	///
	/// # Errors
	///
	/// When the database can't be read.
	pub async fn fill(&self, database: &Database, reads: SessionReads<'_>) -> Result<(), DbError> {
		let needs = reads.needs.into_inner();
		let answers = sessions(database, needs).await?;
		self.store(answers, Instant::now());
		Ok(())
	}
}

/// One pass of identity resolution against the cache ([`SessionStore`]): every answer the cache
/// lacks is recorded and answered with a placeholder, and the pass must then be repeated once
/// [`SessionCache::fill`] has fetched them.
#[derive(Debug)]
pub struct SessionReads<'a> {
	cache: &'a SessionCache,
	now: Instant,
	needs: RefCell<Vec<Need>>,
	/// An Invidious API token was presented; the engine leaves those to Bun (they need a write).
	api_token: RefCell<bool>,
}

impl<'a> SessionReads<'a> {
	#[must_use]
	pub fn new(cache: &'a SessionCache) -> Self {
		Self {
			cache,
			now: Instant::now(),
			needs: RefCell::new(Vec::new()),
			api_token: RefCell::new(false),
		}
	}

	/// Whether the pass had every answer it asked for.
	#[must_use]
	pub fn complete(&self) -> bool {
		self.needs.borrow().is_empty()
	}

	/// Whether the request presented an Invidious API token.
	#[must_use]
	pub fn asked_for_api_token(&self) -> bool {
		*self.api_token.borrow()
	}

	fn fresh(&self, at: Instant) -> bool {
		self.now.saturating_duration_since(at) < SESSION_TTL
	}

	fn need(&self, need: Need) {
		let mut needs = self.needs.borrow_mut();

		if !needs.contains(&need) {
			needs.push(need);
		}
	}
}

impl SessionStore for SessionReads<'_> {
	fn load_user(&self, user_id: &str) -> Option<UserRecord> {
		let cached = self.cache.with(|state| state.users.get(user_id).cloned());

		match cached {
			Some((user, at)) if self.fresh(at) => user,
			_ => {
				self.need(Need::User(user_id.to_owned()));
				None
			}
		}
	}

	fn is_session_revoked(&self, session_id: &str) -> bool {
		let cached = self
			.cache
			.with(|state| state.revoked.get(session_id).copied());

		match cached {
			Some((revoked, at)) if self.fresh(at) => revoked,
			_ => {
				self.need(Need::Session(session_id.to_owned()));
				false
			}
		}
	}

	fn api_token(&self, _hash: &str) -> Option<ApiTokenRecord> {
		*self.api_token.borrow_mut() = true;
		None
	}

	fn touch_api_token(&self, _token_id: &str, _now_ms: i64) {
		// Unreachable: a request with an API token goes to Bun (`asked_for_api_token`).
	}
}

#[cfg(test)]
mod tests {
	use rusqlite::Connection;

	use super::*;
	use crate::images::test_support::TempDir;

	fn database(dir: &TempDir) -> Database {
		let path = dir.0.join("sousvide.db");
		let writer = Connection::open(&path).unwrap_or_else(|e| panic!("{e}"));
		writer
			.execute_batch(
				"PRAGMA journal_mode = WAL;
				CREATE TABLE users (id text PRIMARY KEY, role text NOT NULL DEFAULT 'user');
				CREATE TABLE sessions (id text PRIMARY KEY, userId text NOT NULL, revokedAt integer);
				CREATE TABLE user_avatars (userId text PRIMARY KEY, source text NOT NULL, etag text NOT NULL,
					large blob NOT NULL, small blob NOT NULL, updatedAt integer NOT NULL);
				INSERT INTO users VALUES ('u1', 'user'), ('u2', 'admin');
				INSERT INTO sessions VALUES ('s1', 'u1', NULL), ('s2', 'u1', 123);
				INSERT INTO user_avatars VALUES ('u1', 'upload', '0123456789abcdef', x'4c41524745', x'534d414c4c', 0);",
			)
			.unwrap_or_else(|e| panic!("{e}"));

		Database::new(path)
	}

	#[tokio::test]
	async fn reads_avatars_by_user_and_etag() {
		let dir = TempDir::new("db-avatars");
		let database = database(&dir);

		let large = avatar(&database, "u1", "0123456789abcdef", AvatarSize::Large)
			.await
			.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(large.as_deref(), Some(&b"LARGE"[..]));

		let small = avatar(&database, "u1", "0123456789abcdef", AvatarSize::Small)
			.await
			.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(small.as_deref(), Some(&b"SMALL"[..]));

		let stale = avatar(&database, "u1", "fedcba9876543210", AvatarSize::Large)
			.await
			.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(stale, None);
	}

	#[tokio::test]
	async fn the_connection_is_read_only() {
		let dir = TempDir::new("db-readonly");
		let database = database(&dir);
		let written = database
			.read(|connection| {
				connection.execute("DELETE FROM users", [])?;
				Ok::<_, DbError>(())
			})
			.await;

		assert!(written.is_err());
	}

	#[tokio::test]
	async fn a_missing_database_is_an_error() {
		let dir = TempDir::new("db-missing");
		let database = Database::new(dir.0.join("absent.db"));

		assert!(
			avatar(&database, "u1", "0123456789abcdef", AvatarSize::Large)
				.await
				.is_err()
		);
	}

	#[tokio::test]
	async fn session_reads_fill_from_the_database_then_answer_from_the_cache() {
		let dir = TempDir::new("db-sessions");
		let database = database(&dir);
		let cache = SessionCache::new();

		let first = SessionReads::new(&cache);
		assert_eq!(first.load_user("u2"), None);
		assert!(!first.is_session_revoked("s2"));
		assert!(!first.complete());
		cache
			.fill(&database, first)
			.await
			.unwrap_or_else(|e| panic!("{e}"));

		let second = SessionReads::new(&cache);
		assert_eq!(
			second.load_user("u2"),
			Some(UserRecord {
				id: "u2".to_owned(),
				role: Role::Admin
			})
		);
		assert!(second.is_session_revoked("s2"));
		assert!(second.complete());

		let third = SessionReads::new(&cache);
		assert_eq!(third.load_user("gone"), None);
		assert!(!third.is_session_revoked("s1"));
		cache
			.fill(&database, third)
			.await
			.unwrap_or_else(|e| panic!("{e}"));

		let fourth = SessionReads::new(&cache);
		assert_eq!(fourth.load_user("gone"), None);
		assert!(!fourth.is_session_revoked("s1"));
		assert!(fourth.complete());
	}
}
