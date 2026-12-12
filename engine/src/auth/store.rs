//! The database reads that deciding a request's user needs, behind [`SessionStore`], so M2's
//! rusqlite layer can plug in. [`MemorySessionStore`] serves tests and benchmarks.
//!
//! # What the engine must read per request, and why
//!
//! The app answers these from its own process memory, which the engine can't see:
//!
//! - **Revoked sessions.** `verifyAccess` consults an in-memory set that a sign-out, a "sign out
//!   everywhere" or refresh-token reuse adds to, filled from `sessions.revoked_at` at boot. An access
//!   token stays valid for up to ten minutes plus the 30 s tolerance after it was issued, so without
//!   a revocation check a revoked session keeps working in the engine until its token expires.
//!   [`SessionStore::is_session_revoked`] must therefore reflect `sessions.revoked_at` with at most a
//!   few seconds of lag (a read per request, or a cache invalidated on revocation).
//! - **Deleted users.** `loadUser` reads `users` through a five-minute cache that the app clears
//!   when a user changes or is deleted. [`SessionStore::load_user`] must not serve a deleted user for
//!   longer than that.
//! - **Invidious API tokens.** `svt_` tokens live only in `api_tokens` (by SHA-256), behind a
//!   five-minute cache the app clears on revocation. A revoked token must stop working in the engine
//!   just as fast, and a token used for the first time in an hour gets its `last_used_at` bumped,
//!   which is a write ([`SessionStore::touch_api_token`]).
//!
//! Implementations are called synchronously from identity resolution; one backed by SQLite should
//! either answer from a cache it keeps fresh or be called from `spawn_blocking`.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, PoisonError};

/// The account role (`users.role`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
	User,
	Admin,
}

/// What the engine needs of a user row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserRecord {
	pub id: String,
	pub role: Role,
}

/// A row of `api_tokens`, as the token resolver needs it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiTokenRecord {
	/// `api_tokens.id`.
	pub id: String,
	pub user_id: String,
	pub scopes: Vec<String>,
	/// Milliseconds since the epoch.
	pub last_used_at_ms: i64,
	/// The absolute expiry in milliseconds since the epoch, if the token has one.
	pub expires_at_ms: Option<i64>,
	/// Whether `revoked_at` is set.
	pub revoked: bool,
}

/// The reads (and the one write) identity resolution makes against the database.
pub trait SessionStore {
	/// The user with this id, or `None` when there is none (deleted, or never existed).
	fn load_user(&self, user_id: &str) -> Option<UserRecord>;

	/// Whether the session family was revoked (`sessions.revoked_at` is set). A session row that no
	/// longer exists is not revoked: the app doesn't check that an access token's session still
	/// exists, and a swept session's tokens have long expired.
	fn is_session_revoked(&self, session_id: &str) -> bool;

	/// The API token whose SHA-256 (hex) is `hash`.
	fn api_token(&self, hash: &str) -> Option<ApiTokenRecord>;

	/// Sets the token's `last_used_at` to `now_ms`.
	fn touch_api_token(&self, token_id: &str, now_ms: i64);
}

#[derive(Debug, Default)]
struct MemoryState {
	users: HashMap<String, UserRecord>,
	revoked: HashSet<String>,
	tokens: HashMap<String, ApiTokenRecord>,
}

/// A [`SessionStore`] in memory, for tests and benchmarks.
#[derive(Debug, Default)]
pub struct MemorySessionStore {
	state: Mutex<MemoryState>,
}

impl MemorySessionStore {
	#[must_use]
	pub fn new() -> Self {
		Self::default()
	}

	fn with<T>(&self, f: impl FnOnce(&mut MemoryState) -> T) -> T {
		f(&mut self.state.lock().unwrap_or_else(PoisonError::into_inner))
	}

	pub fn add_user(&self, user: UserRecord) {
		self.with(|state| state.users.insert(user.id.clone(), user));
	}

	pub fn remove_user(&self, user_id: &str) {
		self.with(|state| state.users.remove(user_id));
	}

	pub fn revoke_session(&self, session_id: &str) {
		self.with(|state| state.revoked.insert(session_id.to_owned()));
	}

	/// Stores a token under the SHA-256 hex of its plaintext.
	pub fn add_api_token(&self, hash: &str, token: ApiTokenRecord) {
		self.with(|state| state.tokens.insert(hash.to_owned(), token));
	}

	/// The token's stored `last_used_at`, for tests of the touch.
	#[must_use]
	pub fn api_token_last_used(&self, token_id: &str) -> Option<i64> {
		self.with(|state| {
			state
				.tokens
				.values()
				.find(|token| token.id == token_id)
				.map(|token| token.last_used_at_ms)
		})
	}
}

impl SessionStore for MemorySessionStore {
	fn load_user(&self, user_id: &str) -> Option<UserRecord> {
		self.with(|state| state.users.get(user_id).cloned())
	}

	fn is_session_revoked(&self, session_id: &str) -> bool {
		self.with(|state| state.revoked.contains(session_id))
	}

	fn api_token(&self, hash: &str) -> Option<ApiTokenRecord> {
		self.with(|state| state.tokens.get(hash).cloned())
	}

	fn touch_api_token(&self, token_id: &str, now_ms: i64) {
		self.with(|state| {
			for token in state
				.tokens
				.values_mut()
				.filter(|token| token.id == token_id)
			{
				token.last_used_at_ms = now_ms;
			}
		});
	}
}
