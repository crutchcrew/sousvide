//! Sessions and their tokens, ported from `server/auth/tokens.ts` (`createTokenService`) and
//! `server/auth/session.ts`: the access JWT, session rows, refresh-token rotation with reuse
//! detection, the session list and revocation. Statement for statement the same writes, so a
//! session the engine opens Bun refreshes, and the reverse.
//!
//! - **Access token.** jose's `SignJWT`: header `{"alg":"HS256","kid":…}`, payload
//!   `{"sid","sub","iat","exp"}` (that order), `exp = iat + 600`, base64url without padding,
//!   HMAC-SHA-256 keyed with the first secret's UTF-8 bytes.
//! - **Secrets.** `randomToken`: OS random bytes as unpadded base64url, 16 for a session id and 32
//!   for a refresh token. Only the refresh token's SHA-256 (hex) is stored.
//! - **Rotation.** The successor of a refresh token is derived (HMAC-SHA-256 under the
//!   `refresh-successor` key of `sid\0parent`), so a replay inside the 30-second grace window gets
//!   the same successor back; a replay after it revokes the family (`reuse`).
//! - **Revocations.** Bun keeps revoked session ids in memory for its access-token checks, so every
//!   revocation here returns [`Invalidation::SessionRevoked`] for the reply to carry.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, Mac};
use rusqlite::{OptionalExtension as _, Transaction, params};
use sha2::{Digest as _, Sha256};

use crate::api::invalidate::Invalidation;
use crate::api::json::string;
use crate::api::{Call, HttpError};
use crate::auth::secrets::{AuthSecrets, REFRESH_SUCCESSOR_INFO, derive_key, kid};

/// `ACCESS_TTL_SECONDS`.
pub const ACCESS_TTL_SECONDS: i64 = 600;

/// `GRACE_MS`.
const GRACE_MS: i64 = 30_000;

/// `MAX_ROTATED_HASHES`.
const MAX_ROTATED_HASHES: usize = 200;

const DAY_MS: i64 = 86_400_000;

/// `KEY_INFO` of `server/invites.ts`.
const INVITE_KEY_INFO: &str = "sousvide invite code v1";

/// A session's client (`SessionClient`), with its lifetimes (`LIFETIMES`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Client {
	Web,
	Ios,
	Tvos,
}

impl Client {
	#[must_use]
	pub fn parse(value: &str) -> Option<Self> {
		match value {
			"web" => Some(Self::Web),
			"ios" => Some(Self::Ios),
			"tvos" => Some(Self::Tvos),
			_ => None,
		}
	}

	#[must_use]
	pub fn name(self) -> &'static str {
		match self {
			Self::Web => "web",
			Self::Ios => "ios",
			Self::Tvos => "tvos",
		}
	}

	#[must_use]
	pub fn idle_ms(self) -> i64 {
		match self {
			Self::Web => 30 * DAY_MS,
			Self::Ios | Self::Tvos => 90 * DAY_MS,
		}
	}

	#[must_use]
	pub fn absolute_ms(self) -> i64 {
		match self {
			Self::Web => 90 * DAY_MS,
			Self::Ios | Self::Tvos => 365 * DAY_MS,
		}
	}
}

/// The keys the account area derives from the auth secrets.
pub struct Keys {
	/// The first secret, which signs access tokens.
	signing: Vec<u8>,
	kid: String,
	/// The `refresh-successor` key of every secret, the first one first.
	successor: Vec<[u8; 32]>,
	/// The invite-code key of every secret (`inviteKeys`).
	pub invite: Vec<[u8; 32]>,
}

impl Keys {
	fn new(secrets: &AuthSecrets) -> Self {
		Self {
			signing: secrets.signing().as_bytes().to_vec(),
			kid: kid(secrets.signing()),
			successor: secrets
				.all()
				.iter()
				.map(|secret| derive_key(secret, REFRESH_SUCCESSOR_INFO))
				.collect(),
			invite: secrets
				.all()
				.iter()
				.map(|secret| derive_key(secret, INVITE_KEY_INFO))
				.collect(),
		}
	}

	/// `signAccess({ sub, sid })` at `now_ms`.
	#[must_use]
	pub fn sign_access(&self, sub: &str, sid: &str, now_ms: u64) -> String {
		let issued_at = i64::try_from(now_ms / 1000).unwrap_or(i64::MAX);
		let header = format!(r#"{{"alg":"HS256","kid":{}}}"#, string(&self.kid));
		let payload = format!(
			r#"{{"sid":{},"sub":{},"iat":{issued_at},"exp":{}}}"#,
			string(sid),
			string(sub),
			issued_at + ACCESS_TTL_SECONDS
		);
		let input = format!(
			"{}.{}",
			URL_SAFE_NO_PAD.encode(header),
			URL_SAFE_NO_PAD.encode(payload)
		);

		format!(
			"{input}.{}",
			URL_SAFE_NO_PAD.encode(hmac(&self.signing, input.as_bytes()))
		)
	}

	/// The successor of `parent` under every secret's key, the current one first.
	fn successors(&self, session_id: &str, parent: &str) -> Vec<String> {
		self.successor
			.iter()
			.map(|key| successor_token(key, session_id, parent))
			.collect()
	}
}

fn hmac(key: &[u8], message: &[u8]) -> [u8; 32] {
	let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).unwrap_or_else(|_| unreachable!());
	mac.update(message);
	mac.finalize().into_bytes().into()
}

/// SHA-256 in hex.
#[must_use]
pub fn sha256_hex(value: &[u8]) -> String {
	hex(&Sha256::digest(value))
}

fn hex(bytes: &[u8]) -> String {
	use std::fmt::Write as _;

	let mut hex = String::with_capacity(bytes.len() * 2);

	for byte in bytes {
		let _ = write!(hex, "{byte:02x}");
	}

	hex
}

/// HMAC-SHA-256 in hex (`new CryptoHasher('sha256', key).update(text).digest('hex')`).
#[must_use]
pub fn hmac_hex(key: &[u8], text: &str) -> String {
	hex(&hmac(key, text.as_bytes()))
}

/// `successorToken(key, sessionId, parent)`.
fn successor_token(key: &[u8; 32], session_id: &str, parent: &str) -> String {
	URL_SAFE_NO_PAD.encode(hmac(key, format!("{session_id}\0{parent}").as_bytes()))
}

/// `randomToken(bytes)`: OS random bytes as unpadded base64url.
pub fn random_token(bytes: usize) -> Result<String, HttpError> {
	let mut buffer = vec![0_u8; bytes];
	getrandom::fill(&mut buffer).map_err(HttpError::internal)?;

	Ok(URL_SAFE_NO_PAD.encode(buffer))
}

/// The account keys of the instance's secrets, or `None` while they don't exist yet (Bun writes
/// the secret file on its first boot): the route hands the request to Bun then.
pub fn keys(call: &Call) -> Option<Arc<Keys>> {
	type Cached = Option<((Vec<String>, PathBuf), Arc<Keys>)>;
	static CACHE: Mutex<Cached> = Mutex::new(None);

	let config = &call.shared.config;
	let wanted = (config.auth_secrets.clone(), config.data_dir.clone());
	let mut cache = CACHE
		.lock()
		.unwrap_or_else(std::sync::PoisonError::into_inner);

	if let Some((source, keys)) = cache.as_ref()
		&& *source == wanted
	{
		return Some(Arc::clone(keys));
	}

	let secrets = AuthSecrets::read(&config.auth_secrets, &config.data_dir).ok()??;
	let keys = Arc::new(Keys::new(&secrets));
	*cache = Some((wanted, Arc::clone(&keys)));

	Some(keys)
}

/// `summarizeUserAgent`: "Firefox on macOS", never the raw header.
#[must_use]
pub fn summarize_user_agent(user_agent: Option<&str>) -> Option<String> {
	let agent = user_agent.filter(|agent| !agent.is_empty())?;

	let browser = if agent.contains("Edg/") {
		Some("Edge")
	} else if agent.contains("OPR/") || agent.contains("Opera") {
		Some("Opera")
	} else if agent.contains("Firefox/") {
		Some("Firefox")
	} else if agent.contains("Chrome/") || agent.contains("CriOS/") {
		Some("Chrome")
	} else if agent.contains("Safari/") {
		Some("Safari")
	} else {
		None
	};

	let os = if agent.contains("Android") {
		Some("Android")
	} else if agent.contains("iPhone") || agent.contains("iPad") || agent.contains("iPod") {
		Some("iOS")
	} else if agent.contains("Windows") {
		Some("Windows")
	} else if agent.contains("Mac OS X") || agent.contains("Macintosh") {
		Some("macOS")
	} else if agent.contains("Linux") || agent.contains("X11") {
		Some("Linux")
	} else {
		None
	};

	match (browser, os) {
		(Some(browser), Some(os)) => Some(format!("{browser} on {os}")),
		(browser, os) => browser.or(os).map(str::to_owned),
	}
}

/// What `createSession` stores about the device (`SessionMeta`).
#[derive(Debug, Clone)]
pub struct Meta {
	pub client: Client,
	pub device_name: Option<String>,
	pub app_version: Option<String>,
	/// The raw `User-Agent`, summarized before it is stored.
	pub user_agent: Option<String>,
}

/// A session just opened (`NewSession`).
#[derive(Debug, Clone)]
pub struct NewSession {
	pub session_id: String,
	pub refresh_token: String,
	pub expires_at: i64,
}

/// `createSession(userId, userAgent, meta)` in an open transaction, at `at` (ms).
pub fn create_session(
	tx: &Transaction<'_>,
	user_id: &str,
	meta: &Meta,
	at: i64,
) -> Result<NewSession, HttpError> {
	let session_id = random_token(16)?;
	let refresh_token = random_token(32)?;
	let expires_at = at + meta.client.absolute_ms();

	tx.execute(
		"INSERT INTO sessions (id, userId, expiresAt, createdAt, lastUsedAt, revokedAt, userAgent, client, deviceName, appVersion) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)",
		params![
			session_id,
			user_id,
			expires_at,
			at,
			summarize_user_agent(meta.user_agent.as_deref()),
			meta.client.name(),
			meta.device_name,
			meta.app_version,
		],
	)?;
	tx.execute(
		"INSERT INTO refresh_tokens (hash, sessionId, createdAt, rotatedAt) VALUES (?, ?, ?, NULL)",
		params![sha256_hex(refresh_token.as_bytes()), session_id, at],
	)?;

	Ok(NewSession {
		session_id,
		refresh_token,
		expires_at,
	})
}

/// `revokeFamily(tx, sessionId, at)`: the write, and the event that tells Bun's revoked set.
pub fn revoke_family(
	tx: &Transaction<'_>,
	session_id: &str,
	at: i64,
) -> Result<Invalidation, HttpError> {
	tx.execute(
		"UPDATE sessions SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL",
		params![at, session_id],
	)?;

	Ok(Invalidation::SessionRevoked {
		session_id: session_id.to_owned(),
		revoked_at: at,
	})
}

/// `revokeAllSessions(userId, { except })`.
pub fn revoke_all_sessions(
	tx: &Transaction<'_>,
	user_id: &str,
	except: Option<&str>,
	at: i64,
) -> Result<Vec<Invalidation>, HttpError> {
	let ids: Vec<String> = match except {
		Some(except) => tx
			.prepare("SELECT id FROM sessions WHERE userId = ? AND revokedAt IS NULL AND id <> ?")?
			.query_map(params![user_id, except], |row| row.get(0))?
			.collect::<Result<_, _>>()?,
		None => tx
			.prepare("SELECT id FROM sessions WHERE userId = ? AND revokedAt IS NULL")?
			.query_map(params![user_id], |row| row.get(0))?
			.collect::<Result<_, _>>()?,
	};

	ids.iter().map(|id| revoke_family(tx, id, at)).collect()
}

/// What `rotate` came to (`RotateResult`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Rotated {
	/// A new refresh token (`rotated`), or the one the client should hold now (`grace`; `None`
	/// when a replay's successor can't be named).
	Next {
		user_id: String,
		session_id: String,
		expires_at: i64,
		refresh_token: Option<String>,
	},
	/// A rotated token replayed after the grace window: the family is revoked.
	Reuse(Invalidation),
	Invalid,
}

/// The row `rotateOnce` reads.
struct Family {
	session_id: String,
	user_id: String,
	client: Client,
	expires_at: i64,
	created_at: i64,
	last_used_at: Option<i64>,
	revoked: bool,
	rotated_at: Option<i64>,
}

/// `rotateOnce(presented, hash, successorKeys)` in an immediate transaction, at `at` (ms).
pub fn rotate(
	tx: &Transaction<'_>,
	keys: &Keys,
	presented: &str,
	at: i64,
) -> Result<Rotated, HttpError> {
	let hash = sha256_hex(presented.as_bytes());
	let row = tx
		.query_row(
			"SELECT sessions.id, sessions.userId, sessions.client, sessions.expiresAt, sessions.createdAt, sessions.lastUsedAt, sessions.revokedAt, refresh_tokens.rotatedAt FROM refresh_tokens INNER JOIN sessions ON sessions.id = refresh_tokens.sessionId WHERE refresh_tokens.hash = ?",
			params![hash],
			|row| {
				let client: String = row.get(2)?;
				let revoked_at: Option<i64> = row.get(6)?;

				let Some(client) = Client::parse(&client) else {
					return Ok(None);
				};

				Ok(Some(Family {
					session_id: row.get(0)?,
					user_id: row.get(1)?,
					client,
					expires_at: row.get(3)?,
					created_at: row.get(4)?,
					last_used_at: row.get(5)?,
					// `row.revokedAt` is a Date: the epoch itself is truthy too
					revoked: revoked_at.is_some(),
					rotated_at: row.get(7)?,
				}))
			},
		)
		.optional()?;

	let Some(Some(row)) = row else {
		return Ok(Rotated::Invalid);
	};

	if row.revoked {
		return Ok(Rotated::Invalid);
	}

	let last_used = row.last_used_at.unwrap_or(row.created_at);

	if row.expires_at <= at || last_used + row.client.idle_ms() <= at {
		return Ok(Rotated::Invalid);
	}

	let next = |refresh_token: Option<String>| Rotated::Next {
		user_id: row.user_id.clone(),
		session_id: row.session_id.clone(),
		expires_at: row.expires_at,
		refresh_token,
	};

	if let Some(rotated_at) = row.rotated_at {
		if at - rotated_at <= GRACE_MS {
			return Ok(next(find_successor(tx, keys, &row.session_id, presented)?));
		}

		return Ok(Rotated::Reuse(revoke_family(tx, &row.session_id, at)?));
	}

	if let Some(last_used_at) = row.last_used_at
		&& at - last_used_at <= GRACE_MS
	{
		return Ok(next(Some(presented.to_owned())));
	}

	let Some(key) = keys.successor.first() else {
		return Err(HttpError::internal("no auth secret"));
	};
	let refresh_token = successor_token(key, &row.session_id, presented);

	tx.execute(
		"UPDATE refresh_tokens SET rotatedAt = ? WHERE hash = ?",
		params![at, hash],
	)?;
	tx.execute(
		"INSERT INTO refresh_tokens (hash, sessionId, createdAt, rotatedAt) VALUES (?, ?, ?, NULL)",
		params![sha256_hex(refresh_token.as_bytes()), row.session_id, at],
	)?;

	let stale: Vec<String> = tx
		.prepare(
			"SELECT hash FROM refresh_tokens WHERE sessionId = ? AND rotatedAt IS NOT NULL ORDER BY rotatedAt DESC, createdAt DESC",
		)?
		.query_map(params![row.session_id], |row| row.get(0))?
		.skip(MAX_ROTATED_HASHES)
		.collect::<Result<_, _>>()?;

	if !stale.is_empty() {
		let placeholders = vec!["?"; stale.len()].join(", ");
		tx.execute(
			&format!("DELETE FROM refresh_tokens WHERE hash IN ({placeholders})"),
			rusqlite::params_from_iter(stale.iter()),
		)?;
	}

	tx.execute(
		"UPDATE sessions SET lastUsedAt = ? WHERE id = ?",
		params![at, row.session_id],
	)?;

	Ok(next(Some(refresh_token)))
}

/// `findSuccessor`: the unrotated successor of `presented` under any secret.
fn find_successor(
	tx: &Transaction<'_>,
	keys: &Keys,
	session_id: &str,
	presented: &str,
) -> Result<Option<String>, HttpError> {
	let candidates = keys.successors(session_id, presented);
	let hashes: Vec<String> = candidates
		.iter()
		.map(|candidate| sha256_hex(candidate.as_bytes()))
		.collect();
	let placeholders = vec!["?"; hashes.len()].join(", ");
	let live: Option<String> = tx
		.query_row(
			&format!(
				"SELECT hash FROM refresh_tokens WHERE hash IN ({placeholders}) AND rotatedAt IS NULL"
			),
			rusqlite::params_from_iter(hashes.iter()),
			|row| row.get(0),
		)
		.optional()?;

	Ok(live.and_then(|live| {
		candidates
			.into_iter()
			.zip(hashes)
			.find(|(_, hash)| *hash == live)
			.map(|(candidate, _)| candidate)
	}))
}

/// `Set-Cookie` lines that clear both session cookies (`clearSessionCookies`), as Astro writes
/// `cookies.delete(name, { path: '/', secure })`.
#[must_use]
pub fn clear_cookies(https: bool) -> [String; 2] {
	let (access, refresh) = crate::auth::identity::cookie_names(https);
	let secure = if https { "; Secure" } else { "" };

	[access, refresh].map(|name| {
		format!("{name}=deleted; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT{secure}")
	})
}

#[cfg(test)]
mod tests {
	use super::*;

	fn keys(secrets: &[&str]) -> Keys {
		let secrets = AuthSecrets::new(secrets.iter().map(|s| (*s).to_owned()).collect())
			.unwrap_or_else(|e| panic!("{e}"));
		Keys::new(&secrets)
	}

	#[test]
	fn invite_codes_hash_as_bun_hashes_them() {
		// `hashCode(await deriveKey(secret, 'sousvide invite code v1'), 'KMPRTW')` in `server/invites.ts`
		let key = derive_key("sousvide-test-secret-0123456789abcdef", INVITE_KEY_INFO);

		assert_eq!(
			hmac_hex(&key, "KMPRTW"),
			"12e4b8e37f221d30a199ba0a994ead1f2cc44be3498511eed93514073db8b49f"
		);
	}

	#[test]
	fn successors_match_bun_s_digest() {
		// `new Bun.CryptoHasher('sha256', new Uint8Array(32).fill(7)).update('sid\0parent').digest('base64url')`
		assert_eq!(
			successor_token(&[7; 32], "sid", "parent"),
			"VcMKoWLHutwvqMzPAmXVEou8LrI4oKweaTpG4CCIaao"
		);
	}

	#[test]
	fn signs_access_tokens_the_verifier_accepts() {
		let secret = "a".repeat(40);
		let keys = keys(&[&secret]);
		let token = keys.sign_access("user1", "sess1", 1_800_000_000_123);
		let verifier = crate::auth::access::AccessVerifier::new(
			&AuthSecrets::new(vec![secret]).unwrap_or_else(|e| panic!("{e}")),
		);
		let claims = verifier
			.verify(&token, 1_800_000_000_500)
			.unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(
			(claims.sub.as_str(), claims.sid.as_str()),
			("user1", "sess1")
		);

		let payload = token.split('.').nth(1).unwrap_or_default();
		let payload = URL_SAFE_NO_PAD.decode(payload).unwrap_or_default();
		assert_eq!(
			String::from_utf8_lossy(&payload),
			r#"{"sid":"sess1","sub":"user1","iat":1800000000,"exp":1800000600}"#
		);
	}

	#[test]
	fn summarizes_user_agents_like_the_app() {
		let safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
		assert_eq!(
			summarize_user_agent(Some(safari)).as_deref(),
			Some("Safari on macOS")
		);
		assert_eq!(summarize_user_agent(Some("curl/8")), None);
		assert_eq!(
			summarize_user_agent(Some("Sousvide/1 (iPhone)")).as_deref(),
			Some("iOS")
		);
		assert_eq!(summarize_user_agent(Some("")), None);
		assert_eq!(summarize_user_agent(None), None);
	}

	#[test]
	fn random_tokens_have_bun_s_lengths() {
		let id = random_token(16).unwrap_or_default();
		let refresh = random_token(32).unwrap_or_default();
		assert_eq!((id.len(), refresh.len()), (22, 43));
		assert!(
			refresh
				.bytes()
				.all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
		);
	}
}
