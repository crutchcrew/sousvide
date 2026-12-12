//! `api:account`: the account, its preferences, avatar and connected apps (`/api/account/**`), the
//! apps' sessions (`/api/auth/sessions/**`, `/api/auth/refresh`, `/api/auth/register`) and the
//! instance document (`/api/instance`).
//!
//! Ports the routes under `pages/api/account/`, `pages/api/auth/{sessions,refresh,register}` and
//! `pages/api/instance.ts`, with what they call: `server/auth/tokens.ts` ([`session`]),
//! `server/password-work.ts` and `password-policy.ts` ([`password`]), the preferences of
//! `features/account/server.ts` ([`preferences`]), `server/auth.ts` (`register`,
//! `requireRecentAuth`), `server/auth/attempt.ts`, `server/avatar.ts` and `server/invites.ts`.
//!
//! **Forwarded, before anything is spent or written** (`Call::forward`), when the engine can't
//! decide exactly as Bun would:
//!
//! - a body that isn't JSON the engine reads as `JSON.parse` does, or that the route's arktype
//!   schema would refuse (Bun answers with arktype's message);
//! - text that Unicode rules decide (a non-ASCII username, password, display name, email or
//!   invitation; an invitation that may be a link);
//! - work that needs the network or Bun's memory: a Gravatar import (`PUT /api/account/avatar`
//!   with a JSON body or `?source=gravatar`, a registration that gives an email);
//! - a stored password hash that isn't argon2, stored preferences that aren't a JSON object, an
//!   image the engine can't decode (AVIF), and a missing secret file.
//!
//! **Bun's memory.** Every write tells Bun what went stale before the response leaves ([`Invalidation`]):
//! the user cache, revoked sessions, API tokens, cached Basic credentials, approved pairings and
//! the recommendation pool. The sign-in backoff lives in Bun and is shared with the sign-in form,
//! so a password check reports to `POST /api/engine/signin-attempt` ([`signin`]); the sign-in,
//! registration and invitation buckets are Bun's too (`SPENDERS`). The refresh bucket is only this
//! area's, so the engine counts it.

mod auth;
mod avatar;
pub mod js_value;
pub mod password;
pub mod preferences;
mod profile;
pub mod session;
mod signin;

use http::header::{self, HeaderValue};
use http::{Method, StatusCode};
use rusqlite::{Connection, OptionalExtension as _, params};
use serde::Serialize;

use self::js_value::Js;
use crate::api::json::IsoDate;
use crate::api::{Call, HttpError, Reply, Route};

/// The routes, in the order of the TS files.
#[must_use]
#[expect(clippy::too_many_lines, reason = "one table of sixteen routes")]
pub fn routes() -> Vec<Route> {
	password::warm_dummy_hash();

	vec![
		Route::new(
			Method::GET,
			"/api/account",
			"/api/account",
			profile::get_account,
		)
		.user()
		.no_store(),
		Route::new(
			Method::PATCH,
			"/api/account",
			"/api/account",
			profile::patch_account,
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/account",
			"/api/account",
			profile::delete_account,
		)
		.user()
		.no_store(),
		Route::new(
			Method::PUT,
			"/api/account/password",
			"/api/account/password",
			profile::change_password,
		)
		.user()
		.no_store(),
		Route::new(
			Method::PATCH,
			"/api/account/preferences",
			"/api/account/preferences",
			profile::patch_preferences,
		)
		.user()
		.no_store(),
		Route::new(
			Method::PUT,
			"/api/account/avatar",
			"/api/account/avatar",
			avatar::put_avatar,
		)
		.user()
		.no_store(),
		Route::new(
			Method::GET,
			"/api/account/avatar",
			"/api/account/avatar",
			avatar::get_avatar,
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/account/avatar",
			"/api/account/avatar",
			avatar::delete_avatar,
		)
		.user()
		.no_store(),
		Route::new(
			Method::GET,
			"/api/account/tokens",
			"/api/account/tokens",
			profile::list_tokens,
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/account/tokens/{id}",
			"/api/account/tokens/[id]",
			profile::delete_token,
		)
		.user()
		.no_store(),
		Route::new(
			Method::POST,
			"/api/auth/register",
			"/api/auth/register",
			auth::register,
		),
		Route::new(
			Method::POST,
			"/api/auth/refresh",
			"/api/auth/refresh",
			auth::refresh,
		),
		Route::new(
			Method::GET,
			"/api/auth/sessions",
			"/api/auth/sessions",
			auth::list_sessions,
		)
		.user(),
		Route::new(
			Method::POST,
			"/api/auth/sessions",
			"/api/auth/sessions",
			auth::sign_in,
		),
		Route::new(
			Method::DELETE,
			"/api/auth/sessions/{id}",
			"/api/auth/sessions/[id]",
			auth::delete_session,
		)
		.user(),
		Route::new(
			Method::GET,
			"/api/instance",
			"/api/instance",
			auth::instance,
		)
		.no_store(),
	]
}

/// The `users` columns the area reads.
#[derive(Debug, Clone)]
pub(crate) struct UserRow {
	pub id: String,
	pub username: String,
	pub password_hash: String,
	pub display_name: Option<String>,
	pub email: Option<String>,
	pub avatar_url: Option<String>,
	pub role: String,
	pub preferences: String,
	pub created_at: i64,
}

const USER_COLUMNS: &str =
	"id, username, passwordHash, displayName, email, avatarUrl, role, preferences, createdAt";

fn user_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<UserRow> {
	Ok(UserRow {
		id: row.get(0)?,
		username: row.get(1)?,
		password_hash: row.get(2)?,
		display_name: row.get(3)?,
		email: row.get(4)?,
		avatar_url: row.get(5)?,
		role: row.get(6)?,
		preferences: row.get(7)?,
		created_at: row.get(8)?,
	})
}

/// The user with `id`.
pub(crate) fn user_by_id(connection: &Connection, id: &str) -> rusqlite::Result<Option<UserRow>> {
	connection
		.query_row(
			&format!("SELECT {USER_COLUMNS} FROM users WHERE id = ?"),
			params![id],
			user_from_row,
		)
		.optional()
}

/// The user named `username` (already normalized).
pub(crate) fn user_by_name(
	connection: &Connection,
	username: &str,
) -> rusqlite::Result<Option<UserRow>> {
	connection
		.query_row(
			&format!("SELECT {USER_COLUMNS} FROM users WHERE username = ?"),
			params![username],
			user_from_row,
		)
		.optional()
}

/// The signed-in user's row, read fresh; `None` when it is gone (the route then answers as Bun
/// would for a user its cache still held: it hands the request on).
pub(crate) fn signed_in_user(
	call: &Call,
) -> impl Future<Output = Result<Option<UserRow>, HttpError>> + Send + 'static {
	let read = call
		.user()
		.map(|user| user.id.clone())
		.map(|id| call.read(move |connection| Ok(user_by_id(connection, &id)?)));

	async move { read?.await }
}

/// What the password checks need of a request, owned, so their futures stay `Send` (a [`Call`]
/// isn't `Sync`).
pub(crate) struct Ctx {
	shared: std::sync::Arc<crate::api::Shared>,
	client_ip: String,
	spent: crate::api::call::SpentKeys,
}

impl Ctx {
	pub(crate) fn of(call: &Call) -> Self {
		Self {
			shared: std::sync::Arc::clone(&call.shared),
			client_ip: call.client_ip().to_owned(),
			spent: call.spent.clone(),
		}
	}

	/// `clientIp(request, clientAddress)`.
	pub(crate) fn client_ip(&self) -> &str {
		&self.client_ip
	}

	/// [`Call::spend_keyed`].
	pub(crate) async fn spend_keyed(
		&self,
		owner: &'static str,
		checks: Vec<crate::api::limits::KeyedCheck>,
	) -> Result<Option<u64>, HttpError> {
		match self.shared.spend_keyed(owner, &checks).await {
			crate::api::Spent::Allowed(keys) => {
				self.spent.record(keys);
				Ok(None)
			}
			crate::api::Spent::Limited(retry_after) => Ok(Some(retry_after)),
			crate::api::Spent::Indeterminate => Err(HttpError::busy()),
			crate::api::Spent::Unavailable => Err(HttpError::internal(format!(
				"cannot spend the {owner} limit"
			))),
		}
	}

	/// [`Call::bun_post`], as a task of its own: a client that leaves can't cancel it halfway.
	pub(crate) async fn bun_post(
		&self,
		path: &'static str,
		body: String,
	) -> Result<(StatusCode, bytes::Bytes), String> {
		let shared = std::sync::Arc::clone(&self.shared);

		tokio::spawn(async move { shared.bun_post(path, body).await })
			.await
			.map_err(|error| error.to_string())?
	}
}

/// `publicUser(user)`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PublicUser<'a> {
	pub id: &'a str,
	pub username: &'a str,
	pub display_name: Option<&'a str>,
	pub email: Option<&'a str>,
	pub avatar_url: Option<&'a str>,
	pub role: &'a str,
	pub created_at: IsoDate,
}

impl UserRow {
	pub fn public(&self) -> PublicUser<'_> {
		PublicUser {
			id: &self.id,
			username: &self.username,
			display_name: self.display_name.as_deref(),
			email: self.email.as_deref(),
			avatar_url: self.avatar_url.as_deref(),
			role: &self.role,
			created_at: IsoDate(self.created_at),
		}
	}

	/// The stored preferences as `JSON.parse` reads them.
	pub fn preferences(&self) -> Option<Js> {
		Js::parse(&self.preferences)
	}
}

/// `noStore(response)`: `Cache-Control: no-store` on an answer whose route doesn't set it for
/// every answer.
#[must_use]
pub(crate) fn no_store(reply: Reply) -> Reply {
	reply.header(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))
}

/// The request body as `JSON.parse(new TextDecoder().decode(bytes))` reads it, or `None` for Bun
/// to answer: a body that doesn't parse (Bun's own 400), and one with a lone surrogate escape,
/// which the account routes write into JSON text and answer with, where `JSON.stringify` writes it
/// back as the escape (see [`crate::api::body::JsonBody::lone_surrogates`]). A body over
/// `max_bytes` is the 413.
pub(crate) async fn json_body(call: &mut Call, max_bytes: usize) -> Result<Option<Js>, HttpError> {
	let bytes = call.body_bytes(max_bytes).await?;

	Ok(crate::api::body::decode(&bytes)
		.ok()
		.filter(|body| !body.lone_surrogates)
		.map(|body| Js::from(body.value)))
}

/// A body field that must be a string of at most `max` UTF-16 units (`'string <= max'`).
/// `Err(())` when it is present but not one: arktype refuses it, so Bun answers.
pub(crate) fn optional_string(
	body: &js_value::JsObject,
	key: &str,
	max: usize,
) -> Result<Option<String>, ()> {
	match body.get(key) {
		None => Ok(None),
		Some(Js::String(value)) if value.encode_utf16().count() <= max => Ok(Some(value.clone())),
		Some(_) => Err(()),
	}
}

/// A required string field (`'string'`).
pub(crate) fn required_string(body: &js_value::JsObject, key: &str) -> Option<String> {
	match body.get(key) {
		Some(Js::String(value)) => Some(value.clone()),
		_ => None,
	}
}

/// `new HttpError(status, code, message)`.
#[must_use]
pub(crate) fn error(status: StatusCode, code: &'static str, message: &'static str) -> HttpError {
	HttpError::new(status, code, message)
}

/// The 503 a full password queue answers (`PasswordBusyError` through `mapErrors`).
#[must_use]
pub(crate) fn password_busy() -> HttpError {
	HttpError {
		retry_after: Some(password::BUSY_RETRY_AFTER),
		..error(
			StatusCode::SERVICE_UNAVAILABLE,
			"SERVER_BUSY",
			"Too many sign-ins at once. Try again shortly",
		)
	}
}

/// `normalizeDisplayName(value)` for ASCII input: no control characters, trimmed, runs of
/// whitespace collapsed, 1 to 50 characters. `None` when invalid.
#[must_use]
pub(crate) fn normalize_display_name(value: &str) -> Option<String> {
	debug_assert!(value.is_ascii());

	if value.bytes().any(|byte| byte < 0x20 || byte == 0x7F) {
		return None;
	}

	let normalized = value
		.split(' ')
		.filter(|part| !part.is_empty())
		.collect::<Vec<_>>()
		.join(" ");

	(1..=50).contains(&normalized.len()).then_some(normalized)
}

/// `normalizeEmail(input)` for ASCII input: trimmed and lower-cased, or `None` when empty.
#[must_use]
pub(crate) fn normalize_email(input: &str) -> Option<String> {
	let email = input.trim().to_ascii_lowercase();

	(!email.is_empty()).then_some(email)
}

/// A label of the email grammar: `[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?`.
fn is_domain_label(label: &str) -> bool {
	let bytes = label.as_bytes();

	(1..=63).contains(&bytes.len())
		&& bytes
			.iter()
			.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || *byte == b'-')
		&& bytes.first() != Some(&b'-')
		&& bytes.last() != Some(&b'-')
}

/// `isValidEmail(email)`: the WHATWG grammar in lower case, at most 254 characters, the `@` within
/// the first 65.
#[must_use]
pub(crate) fn is_valid_email(email: Option<&str>) -> bool {
	let Some(email) = email else {
		return true;
	};

	let Some((local, domain)) = email.split_once('@') else {
		return false;
	};

	email.len() <= 254
		&& local.len() <= 64
		&& !local.is_empty()
		&& local.bytes().all(|byte| {
			byte.is_ascii_lowercase()
				|| byte.is_ascii_digit()
				|| b".!#$%&'*+/=?^_`{|}~-".contains(&byte)
		})
		&& domain.split('.').all(is_domain_label)
}

/// Whether a SQLite error is the unique violation of `users.email` (`isEmailTakenError`).
#[must_use]
pub(crate) fn is_email_taken(error: &rusqlite::Error) -> bool {
	matches!(
		error,
		rusqlite::Error::SqliteFailure(_, Some(message))
			if message.contains("UNIQUE constraint failed: users.email")
	)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn display_names_normalize_like_the_app() {
		assert_eq!(
			normalize_display_name("  Ada   Lovelace ").as_deref(),
			Some("Ada Lovelace")
		);
		assert_eq!(normalize_display_name("   "), None);
		assert_eq!(normalize_display_name("a\tb"), None);
		assert_eq!(normalize_display_name(&"x".repeat(51)), None);
	}

	#[test]
	fn emails_follow_the_whatwg_grammar() {
		for valid in [
			"a@b",
			"first.last+tag@example.co.uk",
			"x@localhost",
			"a@1-2.io",
		] {
			assert!(is_valid_email(Some(valid)), "{valid}");
		}

		for invalid in [
			"a", "@b", "a@", "a@-b", "a@b-", "a@b..c", "a@b@c", "a b@c", "A@b",
		] {
			assert!(!is_valid_email(Some(invalid)), "{invalid}");
		}

		assert!(!is_valid_email(Some(&format!("{}@b", "a".repeat(65)))));
		assert!(is_valid_email(None));
	}
}
