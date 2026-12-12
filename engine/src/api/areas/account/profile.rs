//! `/api/account`, `/api/account/password`, `/api/account/preferences` and
//! `/api/account/tokens/**`: `pages/api/account/{index,password,preferences}.ts`,
//! `pages/api/account/tokens/**` and `features/account/{commands,server}.ts`.

use http::StatusCode;
use http::header::{self, HeaderValue};
use rusqlite::params;
use serde::Serialize;

use crate::api::invalidate::Invalidation;
use crate::api::json::IsoDate;
use crate::api::{Call, HttpError, Reply};
use crate::auth::identity::Credential;

use super::js_value::{Js, JsObject};
use super::signin::{Attempt, require_recent_auth};
use super::{
	Ctx, UserRow, error, is_email_taken, is_valid_email, json_body, normalize_display_name,
	normalize_email, password, password_busy, preferences, required_string, session,
	signed_in_user,
};

/// `SCHEME_COOKIE`.
const SCHEME_COOKIE: &str = "sousvide:scheme";

/// `APPEARANCE_COOKIE_MAX_AGE`: a year.
const APPEARANCE_COOKIE_MAX_AGE: u64 = 60 * 60 * 24 * 365;

#[derive(Serialize)]
struct AccountBody<'a> {
	user: super::PublicUser<'a>,
	preferences: Js,
}

/// `GET /api/account`: the account and its preferences.
pub async fn get_account(call: Call) -> Result<Reply, HttpError> {
	let Some(user) = signed_in_user(&call).await? else {
		return Ok(call.forward());
	};

	let Some(stored) = user.preferences().as_ref().and_then(preferences::to_user) else {
		return Ok(call.forward());
	};

	Reply::json(&AccountBody {
		user: user.public(),
		preferences: preferences::public(&stored),
	})
}

/// The `PATCH /api/account` body: each field `undefined` (left out), `null` or a string.
#[expect(
	clippy::option_option,
	reason = "a field is left out, null or a string, as in the TS body"
)]
struct ProfileChanges {
	display_name: Option<Option<String>>,
	email: Option<Option<String>>,
}

/// `profileBody`: `displayName?: string <= 200 | null`, `email?: string <= 320 | null`, at least one.
fn profile_changes(body: &Js) -> Option<ProfileChanges> {
	let body = body.as_object()?;

	if body.contains("__proto__") {
		return None;
	}

	let field = |key: &str, max: usize| match body.get(key) {
		None => Some(None),
		Some(Js::Null) => Some(Some(None)),
		Some(Js::String(value)) if value.encode_utf16().count() <= max => {
			Some(Some(Some(value.clone())))
		}
		Some(_) => None,
	};
	let changes = ProfileChanges {
		display_name: field("displayName", 200)?,
		email: field("email", 320)?,
	};

	(changes.display_name.is_some() || changes.email.is_some()).then_some(changes)
}

#[derive(Serialize)]
struct ProfileBody<'a> {
	user: super::PublicUser<'a>,
}

/// `PATCH /api/account` with `{ displayName?, email? }` (`updateProfile`).
pub async fn patch_account(mut call: Call) -> Result<Reply, HttpError> {
	let Some(changes) = json_body(&mut call, 2048)
		.await?
		.as_ref()
		.and_then(profile_changes)
	else {
		return Ok(call.forward());
	};

	let Some(user) = signed_in_user(&call).await? else {
		return Ok(call.forward());
	};

	let name_input = match changes.display_name {
		Some(value) => value,
		None => user.display_name.clone(),
	};
	let email_input = match &changes.email {
		Some(value) => value.clone(),
		None => user.email.clone(),
	};

	// Unicode's NFC, trimming and case folding decide the rest: Bun answers
	if name_input.as_deref().is_some_and(|name| !name.is_ascii())
		|| email_input
			.as_deref()
			.is_some_and(|email| !email.is_ascii())
	{
		return Ok(call.forward());
	}

	let display_name = name_input.as_deref().and_then(normalize_display_name);

	if display_name.is_none()
		&& name_input
			.as_deref()
			.is_some_and(|name| !name.trim().is_empty())
	{
		return Err(error(
			StatusCode::BAD_REQUEST,
			"INVALID_DISPLAY_NAME",
			"Enter a name of 1–50 characters without control characters",
		));
	}

	let email = match changes.email {
		// `normalizeEmail(changes.email ?? '')`
		Some(value) => normalize_email(value.as_deref().unwrap_or_default()),
		None => user.email.clone(),
	};

	if !is_valid_email(email.as_deref()) {
		return Err(error(
			StatusCode::BAD_REQUEST,
			"INVALID_EMAIL",
			"Enter a valid email address.",
		));
	}

	let id = user.id.clone();
	let (name, address) = (display_name.clone(), email.clone());
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);
	let saved = call
		.write(move |connection| {
			match connection.execute(
				"UPDATE users SET displayName = ?, email = ?, updatedAt = ? WHERE id = ?",
				params![name, address, at, id],
			) {
				Ok(_) => Ok(true),
				Err(failure) if is_email_taken(&failure) => Ok(false),
				Err(failure) => Err(failure.into()),
			}
		})
		.await?;

	if !saved {
		return Err(error(
			StatusCode::BAD_REQUEST,
			"EMAIL_IS_ALREADY_TAKEN",
			"This email is already used by another account. Sign in, or use a different address.",
		));
	}

	let updated = UserRow {
		display_name,
		email,
		..user
	};

	Ok(Reply::json(&ProfileBody {
		user: updated.public(),
	})?
	.invalidate(Invalidation::User {
		user_id: updated.id.clone(),
	}))
}

/// The answer to a password re-check that didn't pass, or `None` when it did.
fn refused(attempt: Attempt, invalid: &'static str) -> Option<HttpError> {
	match attempt {
		Attempt::Ok => None,
		Attempt::Invalid => Some(error(StatusCode::BAD_REQUEST, "INVALID_PASSWORD", invalid)),
		Attempt::Limited(retry_after) => Some(HttpError::rate_limited(retry_after)),
		Attempt::Busy => Some(password_busy()),
	}
}

/// The stored hash a re-check verifies, or `None` when Bun must check it (not argon2).
fn checkable(user: &UserRow) -> Option<String> {
	password::verifiable(&user.password_hash).then(|| user.password_hash.clone())
}

/// `DELETE /api/account` with `{ username, password }` (`deleteOwnAccount`).
pub async fn delete_account(mut call: Call) -> Result<Reply, HttpError> {
	let body = json_body(&mut call, 4096).await?;
	let confirmation = body.as_ref().and_then(Js::as_object).and_then(|body| {
		let username = required_string(body, "username")?;
		let password = required_string(body, "password").filter(|password| !password.is_empty())?;

		(!body.contains("__proto__")).then_some((username, password))
	});

	let Some((username, plain)) = confirmation else {
		return Ok(call.forward());
	};

	let Some(user) = signed_in_user(&call).await? else {
		return Ok(call.forward());
	};

	if username != user.username {
		return Err(error(
			StatusCode::BAD_REQUEST,
			"USERNAME_MISMATCH",
			"Username does not match",
		));
	}

	let Some(stored) = checkable(&user) else {
		return Ok(call.forward());
	};

	let attempt = require_recent_auth(&Ctx::of(&call), &user.username, Some(stored), plain).await?;

	if let Some(refusal) = refused(attempt, "Password is incorrect") {
		return Err(refusal);
	}

	let id = user.id.clone();
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);
	let user_id = id.clone();

	// `assertNotLastAdmin`, `revokeAllSessions` and `deleteAccount` in one transaction: the account
	// goes with every session family revoked, or nothing changes
	let revoked = call
		.transaction(move |tx| {
			if last_admin_in(tx, &user_id)? {
				return Ok(None);
			}

			// Revoke first, as Bun does: the events tell Bun's revoked set, the cascade then deletes the rows
			let revoked = session::revoke_all_sessions(tx, &user_id, None, at)?;

			let playlists: Vec<String> = tx
				.prepare("SELECT id FROM playlists WHERE userId = ?")?
				.query_map(params![user_id], |row| row.get(0))?
				.collect::<Result<_, _>>()?;

			for playlist in playlists {
				tx.execute(
					"DELETE FROM playlist_videos WHERE playlistId = ?",
					params![playlist],
				)?;
			}

			tx.execute(
				"DELETE FROM subscriptions WHERE userId = ?",
				params![user_id],
			)?;
			tx.execute("DELETE FROM playlists WHERE userId = ?", params![user_id])?;
			tx.execute("DELETE FROM users WHERE id = ?", params![user_id])?;

			Ok(Some(revoked))
		})
		.await?;

	let Some(mut invalidations) = revoked else {
		return Err(last_admin());
	};

	invalidations.extend([
		Invalidation::PairingsOfUser {
			user_id: id.clone(),
			revoked_at: at,
		},
		Invalidation::User {
			user_id: id.clone(),
		},
		Invalidation::ApiTokensOfUser {
			user_id: id.clone(),
		},
		Invalidation::BasicAuthOfUser { user_id: id },
	]);

	Ok(invalidations
		.into_iter()
		.fold(Reply::no_content(), Reply::invalidate))
}

fn last_admin() -> HttpError {
	error(
		StatusCode::BAD_REQUEST,
		"LAST_ADMIN",
		"Promote another admin before deleting this account",
	)
}

/// `assertNotLastAdmin`: whether `user_id` is the only admin.
fn last_admin_in(connection: &rusqlite::Connection, user_id: &str) -> Result<bool, HttpError> {
	let admins: Vec<String> = connection
		.prepare("SELECT id FROM users WHERE role = 'admin'")?
		.query_map([], |row| row.get(0))?
		.collect::<Result<_, _>>()?;

	Ok(admins.len() == 1 && admins[0] == user_id)
}

/// `PUT /api/account/password` with `{ currentPassword, newPassword }` (`changeAccountPassword`).
pub async fn change_password(mut call: Call) -> Result<Reply, HttpError> {
	let body = json_body(&mut call, 4096).await?;
	let passwords = body.as_ref().and_then(Js::as_object).and_then(|body| {
		let current =
			required_string(body, "currentPassword").filter(|current| !current.is_empty())?;
		let new = required_string(body, "newPassword")?;

		(!body.contains("__proto__")).then_some((current, new))
	});

	let Some((current, new)) = passwords else {
		return Ok(call.forward());
	};

	let Some(user) = signed_in_user(&call).await? else {
		return Ok(call.forward());
	};

	// The policy counts graphemes and folds case by Unicode's rules: Bun answers those
	if !new.is_ascii() || !user.username.is_ascii() {
		return Ok(call.forward());
	}

	let Some(stored) = checkable(&user) else {
		return Ok(call.forward());
	};

	let attempt =
		require_recent_auth(&Ctx::of(&call), &user.username, Some(stored), current).await?;

	if let Some(refusal) = refused(attempt, "Current password is incorrect") {
		return Err(refusal);
	}

	if let Some(problem) = password::check(&new, &user.username) {
		return Err(HttpError::new(
			StatusCode::BAD_REQUEST,
			problem.code(),
			problem.message(),
		));
	}

	let hash = password::hash_queued(new)
		.await
		.map_err(|_| password_busy())?
		.ok_or_else(|| HttpError::internal("cannot hash a password"))?;

	let keep = call
		.identity()
		.and_then(|identity| identity.session_id.clone());
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);
	let user_id = user.id;
	let invalidations = call
		.transaction(move |tx| commit_password(tx, &user_id, &hash, keep.as_deref(), at))
		.await?;

	Ok(invalidations
		.into_iter()
		.fold(Reply::no_content(), Reply::invalidate))
}

/// `changePassword`'s write and every revocation `changeAccountPassword` makes after it, in one
/// transaction: the new hash, every session family but `keep` (`revokeAllSessions`), every API
/// token (`apiTokens.revokeAll`). Either all of it is committed or none: a password can't change
/// while the other devices stay signed in. The events: the user, each revoked family, the user's
/// API tokens, cached Basic credentials and approved TV pairings.
fn commit_password(
	tx: &rusqlite::Transaction<'_>,
	user_id: &str,
	hash: &str,
	keep: Option<&str>,
	at: i64,
) -> Result<Vec<Invalidation>, HttpError> {
	tx.execute(
		"UPDATE users SET passwordHash = ?, updatedAt = ? WHERE id = ?",
		params![hash, at, user_id],
	)?;

	let mut invalidations = vec![Invalidation::User {
		user_id: user_id.to_owned(),
	}];
	invalidations.extend(session::revoke_all_sessions(tx, user_id, keep, at)?);

	tx.execute(
		"UPDATE api_tokens SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL",
		params![at, user_id],
	)?;

	invalidations.extend([
		Invalidation::ApiTokensOfUser {
			user_id: user_id.to_owned(),
		},
		Invalidation::BasicAuthOfUser {
			user_id: user_id.to_owned(),
		},
		Invalidation::PairingsOfUser {
			user_id: user_id.to_owned(),
			revoked_at: at,
		},
	]);

	Ok(invalidations)
}

/// What the preferences transaction came to.
enum Saved {
	Merged(JsObject),
	/// The stored column isn't an object this port reads: Bun answers.
	Unreadable,
}

/// `PATCH /api/account/preferences` (`savePreferences`).
pub async fn patch_preferences(mut call: Call) -> Result<Reply, HttpError> {
	let Some(changes) = json_body(&mut call, 2048)
		.await?
		.as_ref()
		.and_then(preferences::parse_changes)
	else {
		return Ok(call.forward());
	};

	let Some(user) = signed_in_user(&call).await? else {
		return Ok(call.forward());
	};

	// The request's snapshot (`user.preferences`), as `toUser` resolved it
	let Some(snapshot) = user.preferences().as_ref().and_then(preferences::to_user) else {
		return Ok(call.forward());
	};

	let current = snapshot
		.get("sponsorblockCategories")
		.cloned()
		.unwrap_or(Js::Null);
	let id = user.id.clone();
	let posted = changes.clone();
	let hides_ai = changes.contains("hideAiChannels");
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);
	let saved = call
		.transaction(move |tx| {
			let row: Option<String> = rusqlite::OptionalExtension::optional(tx.query_row(
				"SELECT preferences FROM users WHERE id = ?",
				params![id],
				|row| row.get(0),
			))?;

			let stored = match row {
				Some(text) => match Js::parse(&text).as_ref().and_then(preferences::to_stored) {
					Some(stored) => stored,
					None => return Ok(Saved::Unreadable),
				},
				// A deleted account: the request's own snapshot is all there is
				None => snapshot,
			};

			let known = preferences::requested(&posted, &current, &stored);
			let mut merged = stored;
			merged.spread(&known);

			tx.execute(
				"UPDATE users SET preferences = ?, updatedAt = ? WHERE id = ?",
				params![Js::Object(merged.clone()).stringify(), at, id],
			)?;

			// `invalidateRecommendationPool`'s write, with the preferences: the pool leaves out
			// hidden AI channels' videos
			if hides_ai {
				tx.execute(
					"UPDATE feed_recommendation_pools SET builtAt = 0 WHERE userId = ?",
					params![id],
				)?;
			}

			Ok(Saved::Merged(merged))
		})
		.await?;

	let Saved::Merged(merged) = saved else {
		return Ok(call.forward());
	};

	let mut reply = Reply::json(&preferences::public(&merged))?.invalidate(Invalidation::User {
		user_id: user.id.clone(),
	});

	let bearer = call
		.identity()
		.is_some_and(|identity| identity.credential == Credential::Bearer);

	if !bearer && let Some(Js::String(scheme)) = changes.get("colorScheme") {
		let secure = if call.shared.config.https {
			"; Secure"
		} else {
			""
		};
		let cookie = format!(
			"{SCHEME_COOKIE}={scheme}; Max-Age={APPEARANCE_COOKIE_MAX_AGE}; Path=/{secure}; SameSite=Lax"
		);
		reply.headers.append(
			header::SET_COOKIE,
			HeaderValue::from_str(&cookie).map_err(HttpError::internal)?,
		);
	}

	// The memory part of `invalidateRecommendationPool`; the transaction reset `builtAt`
	if hides_ai {
		reply = reply.invalidate(Invalidation::RecommendationPool { user_id: user.id });
	}

	Ok(reply)
}

/// One connected app (`TokenSummary`).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TokenSummary {
	id: String,
	label: String,
	scopes: Js,
	created_at: IsoDate,
	last_used_at: IsoDate,
	expires_at: Option<IsoDate>,
}

#[derive(Serialize)]
struct TokensBody {
	tokens: Vec<TokenSummary>,
}

/// `GET /api/account/tokens`: the live Invidious API tokens, without their hashes.
pub async fn list_tokens(call: Call) -> Result<Reply, HttpError> {
	let id = call.user()?.id.clone();
	let tokens = call
		.read(move |connection| {
			let rows: Vec<(String, String, String, i64, i64, Option<i64>)> = connection
				.prepare(
					"SELECT id, label, scopes, createdAt, lastUsedAt, expiresAt FROM api_tokens WHERE userId = ? AND revokedAt IS NULL",
				)?
				.query_map(params![id], |row| {
					Ok((
						row.get(0)?,
						row.get(1)?,
						row.get(2)?,
						row.get(3)?,
						row.get(4)?,
						row.get(5)?,
					))
				})?
				.collect::<Result<_, _>>()?;

			Ok(rows
				.into_iter()
				.map(|(id, label, scopes, created_at, last_used_at, expires_at)| {
					Js::parse(&scopes).map(|scopes| TokenSummary {
						id,
						label,
						scopes,
						created_at: IsoDate(created_at),
						last_used_at: IsoDate(last_used_at),
						expires_at: expires_at.map(IsoDate),
					})
				})
				.collect::<Option<Vec<_>>>())
		})
		.await?;

	let Some(tokens) = tokens else {
		return Ok(call.forward());
	};

	Reply::json(&TokensBody { tokens })
}

/// `DELETE /api/account/tokens/<id>`: one connected app, or every one with `all`.
pub async fn delete_token(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let id = call.param("id").unwrap_or_default().to_owned();
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);

	if id == "all" {
		let owner = user_id.clone();
		call.write(move |connection| {
			connection.execute(
				"UPDATE api_tokens SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL",
				params![at, owner],
			)?;
			Ok(())
		})
		.await?;

		return Ok(Reply::no_content().invalidate(Invalidation::ApiTokensOfUser { user_id }));
	}

	let hash: Option<String> = call
		.write(move |connection| {
			Ok(rusqlite::OptionalExtension::optional(connection.query_row(
				"UPDATE api_tokens SET revokedAt = ? WHERE id = ? AND userId = ? AND revokedAt IS NULL RETURNING hash",
				params![at, id, user_id],
				|row| row.get(0),
			))?)
		})
		.await?;

	match hash {
		Some(hash) => Ok(Reply::no_content().invalidate(Invalidation::ApiToken { hash })),
		None => Err(error(StatusCode::NOT_FOUND, "NOT_FOUND", "Token not found")),
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn profile_bodies_take_strings_and_nulls() {
		let parse = |text: &str| Js::parse(text).as_ref().and_then(profile_changes);
		let changes = parse(r#"{"displayName":null,"x":1}"#).unwrap_or_else(|| panic!("valid"));
		assert_eq!(changes.display_name, Some(None));
		assert_eq!(changes.email, None);
		assert!(parse(r#"{"x":1}"#).is_none());
		assert!(parse(r#"{"email":5}"#).is_none());
		assert!(parse(&format!(r#"{{"displayName":"{}"}}"#, "a".repeat(201))).is_none());
	}
}
