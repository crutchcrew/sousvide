//! Which user a request names, ported from `initializeIdentity` in `middleware.ts` with
//! `server/auth/bearer.ts`, `session.ts` and the Invidious credential paths.
//!
//! The order is the app's:
//!
//! 1. On a bearer path ([`is_bearer_path`]: `/api/*` outside the Invidious API, `/img/*`,
//!    `/avatars/*`, `/player/*`), an `Authorization: Bearer` header decides alone: a token that
//!    doesn't verify leaves the request anonymous and never falls back to a cookie.
//! 2. On an Invidious compatibility path ([`is_compat_path`]), a `Bearer` header or `SID` cookie
//!    names an `svt_` API token, and `Basic` credentials name an account. Either suppresses the
//!    cookie session, valid or not.
//! 3. Otherwise the access-token cookie (`__Host-at` over HTTPS, `at` over plain HTTP).
//!
//! Two outcomes need work the engine doesn't do, so they come back as a [`Deferral`] and the engine
//! should hand the request to Bun unchanged: rotating a refresh token (an expired or missing access
//! cookie next to a refresh cookie, the case of every browser after ten idle minutes) and checking a
//! Basic password (argon2, with the sign-in limits).

use http::HeaderMap;

use super::access::{AccessClaims, AccessRejection, AccessVerifier};
use super::crypto;
use super::store::{SessionStore, UserRecord};
use crate::js;

/// How long an unused API token stays valid (`API_TOKEN_IDLE_MS`): 180 days.
pub const API_TOKEN_IDLE_MS: i64 = 180 * 86_400_000;

/// How often a used API token's `last_used_at` is written: hourly.
const API_TOKEN_TOUCH_MS: i64 = 3_600_000;

/// The pre-JWT session cookie, which the app deletes whenever a request still carries it.
pub const LEGACY_SESSION_COOKIE: &str = "session";

/// How the request proved who it is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Credential {
	/// The access-token cookie.
	Cookie,
	/// An `Authorization: Bearer` access token (the apps).
	Bearer,
	/// An Invidious API token (`svt_…`), by header or `SID` cookie, with its scopes.
	ApiToken { id: String, scopes: Vec<String> },
}

/// A signed-in request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
	pub user: UserRecord,
	/// The session id for cookie and bearer credentials; API tokens have none.
	pub session_id: Option<String>,
	pub credential: Credential,
}

/// Why a credential that was sent doesn't sign the request in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Why {
	/// `Authorization: Bearer` with no token.
	EmptyToken,
	/// The access token was refused.
	Token(AccessRejection),
	/// The token is valid but its user no longer exists.
	UnknownUser,
	/// The API token is malformed, unknown, revoked or expired.
	ApiToken,
}

/// A credential the request sent and that failed. The request is then anonymous.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rejected {
	/// A bearer token on a bearer path; 401s then carry `error="invalid_token"` (see [`bearer_challenge`]).
	Bearer(Why),
	/// Invidious API credentials on a compatibility path.
	ApiToken(Why),
	/// The access cookie, with no refresh cookie to fall back to.
	Cookie(Why),
}

/// What Bun must do because the engine can't.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Deferral {
	/// The access cookie is missing or refused and a refresh cookie is present: Bun rotates it and
	/// sets new cookies.
	RefreshSession,
	/// `Basic` credentials on a compatibility path: Bun checks the password.
	BasicCredentials,
}

/// The outcome of [`IdentityResolver::resolve`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resolution {
	SignedIn(Identity),
	/// No user. `rejected` names the credential that was sent and failed, if any.
	Anonymous {
		rejected: Option<Rejected>,
	},
	/// The request needs Bun.
	Defer(Deferral),
}

/// Resolves requests to users with the instance's secrets and settings.
#[derive(Debug)]
pub struct IdentityResolver {
	verifier: AccessVerifier,
	access_cookie: &'static str,
	refresh_cookie: &'static str,
	invidious_api: bool,
}

impl IdentityResolver {
	/// `https` is the app's `config.https` (TLS served, or an https `SOUSVIDE_PUBLIC_ORIGIN`), which
	/// picks the cookie names; `invidious_api` is `SOUSVIDE_ENABLE_INVIDIOUS_API=on`.
	#[must_use]
	pub fn new(verifier: AccessVerifier, https: bool, invidious_api: bool) -> Self {
		let (access_cookie, refresh_cookie) = cookie_names(https);

		Self {
			verifier,
			access_cookie,
			refresh_cookie,
			invidious_api,
		}
	}

	/// The verifier, for callers that check a token on their own.
	#[must_use]
	pub fn verifier(&self) -> &AccessVerifier {
		&self.verifier
	}

	/// Who the request to `path` names, at `now_ms`.
	pub fn resolve<S: SessionStore + ?Sized>(
		&self,
		path: &str,
		headers: &HeaderMap,
		store: &S,
		now_ms: u64,
	) -> Resolution {
		let authorization = js::header(headers, "authorization");

		// A bearer header suppresses the cookie fallback, valid or not, so a stale token never rides a cookie.
		if is_bearer_path(path, self.invidious_api)
			&& let Some(token) = bearer_token(authorization.as_deref())
		{
			return match self.access(&token, store, now_ms) {
				Ok((user, claims)) => Resolution::SignedIn(Identity {
					user,
					session_id: Some(claims.sid),
					credential: Credential::Bearer,
				}),
				Err(why) => Resolution::Anonymous {
					rejected: Some(Rejected::Bearer(why)),
				},
			};
		}

		let cookie = js::header(headers, "cookie");

		if is_compat_path(path, self.invidious_api)
			&& let Some(resolution) =
				compat_credentials(authorization.as_deref(), cookie.as_deref(), store, now_ms)
		{
			return resolution;
		}

		if is_static_asset(path) || path == "/login" || path == "/login/" {
			return Resolution::Anonymous { rejected: None };
		}

		let cookie = cookie.as_deref().unwrap_or("");
		let refused =
			match cookie_value(cookie, self.access_cookie).filter(|value| !value.is_empty()) {
				Some(token) => match self.verify_unrevoked(&token, store, now_ms) {
					Ok(claims) => {
						// A valid token whose user is gone is anonymous; the app doesn't try the refresh cookie.
						return match store.load_user(&claims.sub) {
							Some(user) => Resolution::SignedIn(Identity {
								user,
								session_id: Some(claims.sid),
								credential: Credential::Cookie,
							}),
							None => Resolution::Anonymous {
								rejected: Some(Rejected::Cookie(Why::UnknownUser)),
							},
						};
					}
					Err(rejection) => Some(Why::Token(rejection)),
				},
				None => None,
			};

		if cookie_value(cookie, self.refresh_cookie).is_some_and(|value| !value.is_empty()) {
			return Resolution::Defer(Deferral::RefreshSession);
		}

		Resolution::Anonymous {
			rejected: refused.map(Rejected::Cookie),
		}
	}

	fn verify_unrevoked<S: SessionStore + ?Sized>(
		&self,
		token: &str,
		store: &S,
		now_ms: u64,
	) -> Result<AccessClaims, AccessRejection> {
		let claims = self.verifier.verify(token, now_ms)?;

		if store.is_session_revoked(&claims.sid) {
			return Err(AccessRejection::Revoked);
		}

		Ok(claims)
	}

	/// `resolveBearer`: the token's claims and their user.
	fn access<S: SessionStore + ?Sized>(
		&self,
		token: &str,
		store: &S,
		now_ms: u64,
	) -> Result<(UserRecord, AccessClaims), Why> {
		if token.is_empty() {
			return Err(Why::EmptyToken);
		}

		let claims = self
			.verify_unrevoked(token, store, now_ms)
			.map_err(Why::Token)?;
		let user = store.load_user(&claims.sub).ok_or(Why::UnknownUser)?;

		Ok((user, claims))
	}
}

/// `resolveCredentials`: `None` when the request carries no Invidious credentials, so the cookie
/// session applies.
fn compat_credentials<S: SessionStore + ?Sized>(
	authorization: Option<&str>,
	cookie: Option<&str>,
	store: &S,
	now_ms: u64,
) -> Option<Resolution> {
	let authorization = authorization.unwrap_or("");
	let token = invidious_bearer_token(authorization).or_else(|| sid_cookie(cookie.unwrap_or("")));

	if let Some(token) = token {
		let resolution = match resolve_api_token(&token, store, now_ms) {
			Some((user, id, scopes)) => Resolution::SignedIn(Identity {
				user,
				session_id: None,
				credential: Credential::ApiToken { id, scopes },
			}),
			None => Resolution::Anonymous {
				rejected: Some(Rejected::ApiToken(Why::ApiToken)),
			},
		};

		return Some(resolution);
	}

	basic_credentials_present(authorization)
		.then_some(Resolution::Defer(Deferral::BasicCredentials))
}

/// `resolveApiToken`: an `svt_` token's user, id and scopes. Bumps `last_used_at` when it is an hour
/// old, which also extends the idle expiry.
fn resolve_api_token<S: SessionStore + ?Sized>(
	token: &str,
	store: &S,
	now_ms: u64,
) -> Option<(UserRecord, String, Vec<String>)> {
	let well_formed = token.strip_prefix("svt_").is_some_and(|rest| {
		rest.len() == 43
			&& rest
				.bytes()
				.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
	});

	if !well_formed {
		return None;
	}

	let now = i64::try_from(now_ms).unwrap_or(i64::MAX);
	let entry = store
		.api_token(&api_token_hash(token))
		.filter(|entry| !entry.revoked)?;
	let idle_expiry = entry.last_used_at_ms.saturating_add(API_TOKEN_IDLE_MS);
	let expires_at = entry
		.expires_at_ms
		.map_or(idle_expiry, |absolute| absolute.min(idle_expiry));

	if expires_at <= now {
		return None;
	}

	let user = store.load_user(&entry.user_id)?;

	if now - entry.last_used_at_ms >= API_TOKEN_TOUCH_MS {
		store.touch_api_token(&entry.id, now);
	}

	Some((user, entry.id, entry.scopes))
}

/// The token of an Invidious API `Authorization` header: any header whose scheme reads `Bearer`
/// (`/^Bearer(?:\s|$)/iu`), the rest trimmed, possibly empty. `None` for other schemes.
#[must_use]
pub fn invidious_bearer_token(authorization: &str) -> Option<String> {
	let bearer = starts_with_bearer(authorization)
		&& authorization[6..]
			.chars()
			.next()
			.is_none_or(js::is_js_whitespace);

	bearer.then(|| js::trim(&authorization[6..]).to_owned())
}

/// `hashApiToken`: SHA-256, hex.
#[must_use]
pub fn api_token_hash(token: &str) -> String {
	crypto::sha256_hex(token)
}

/// The access and refresh cookie names: `__Host-` prefixed only over HTTPS, where cookies can be `Secure`.
#[must_use]
pub fn cookie_names(https: bool) -> (&'static str, &'static str) {
	if https {
		("__Host-at", "__Host-rt")
	} else {
		("at", "rt")
	}
}

/// `isBearerPath`: the paths the apps call with their access token.
#[must_use]
pub fn is_bearer_path(path: &str, invidious_api: bool) -> bool {
	if path.starts_with("/img/") || path.starts_with("/avatars/") || path.starts_with("/player/") {
		return true;
	}

	path.starts_with("/api/")
		&& path != "/api/v1"
		&& !path.starts_with("/api/v1/")
		&& !is_compat_path(path, invidious_api)
}

/// `isCompatPath`: the Invidious-compatible surface, when it is enabled.
#[must_use]
pub fn is_compat_path(requested: &str, enabled: bool) -> bool {
	let path = if requested.len() > 1 {
		requested.strip_suffix('/').unwrap_or(requested)
	} else {
		requested
	};

	enabled
		&& (["/login", "/authorize_token", "/videoplayback"].contains(&path)
			|| [
				"/api/v1/",
				"/companion/",
				"/vi/",
				"/ggpht/",
				"/sb/",
				"/api/manifest/",
			]
			.iter()
			.any(|prefix| path.starts_with(prefix)))
}

fn is_static_asset(path: &str) -> bool {
	path.starts_with("/_astro/") || path.starts_with("/favicon")
}

fn starts_with_bearer(value: &str) -> bool {
	value
		.get(..6)
		.is_some_and(|prefix| prefix.eq_ignore_ascii_case("bearer"))
}

/// `bearerToken`: the token of an `Authorization: Bearer` header, `Some("")` when it names none, and
/// `None` for any other scheme or a malformed header (`/^Bearer(?:\s+(?<token>\S+))?\s*$/iu`).
#[must_use]
pub fn bearer_token(authorization: Option<&str>) -> Option<String> {
	let value = authorization?;

	if !starts_with_bearer(value) {
		return None;
	}

	let rest = &value[6..];
	let after_space = rest.trim_start_matches(js::is_js_whitespace);

	if after_space.len() == rest.len() {
		// No separator: only trailing nothing is allowed.
		return rest.is_empty().then(String::new);
	}

	let token_end = after_space
		.find(js::is_js_whitespace)
		.unwrap_or(after_space.len());
	let (token, tail) = after_space.split_at(token_end);

	tail.chars()
		.all(js::is_js_whitespace)
		.then(|| token.to_owned())
}

/// The `WWW-Authenticate` value of a 401 on `path` (`bearerChallenge`): `error="invalid_token"` when
/// an anonymous request sent a bearer header to a bearer path, so the app refreshes instead of
/// signing in again. The app adds it to every 401 on a bearer path that lacks one.
#[must_use]
pub fn bearer_challenge(
	path: &str,
	headers: &HeaderMap,
	signed_in: bool,
	invidious_api: bool,
) -> &'static str {
	let authorization = js::header(headers, "authorization");
	let rejected = !signed_in
		&& is_bearer_path(path, invidious_api)
		&& bearer_token(authorization.as_deref()).is_some();

	if rejected {
		r#"Bearer realm="sousvide", error="invalid_token""#
	} else {
		r#"Bearer realm="sousvide""#
	}
}

/// `sidCookie`: the first `SID=` value of the raw `Cookie` header (`/(?:^|;)\s*SID=(?<sid>[^;]*)/u`).
#[must_use]
pub fn sid_cookie(cookie: &str) -> Option<String> {
	let starts = std::iter::once(0).chain(cookie.match_indices(';').map(|(index, _)| index + 1));

	starts.into_iter().find_map(|start| {
		let rest = cookie[start..].trim_start_matches(js::is_js_whitespace);
		let value = rest.strip_prefix("SID=")?;

		Some(value[..value.find(';').unwrap_or(value.len())].to_owned())
	})
}

/// Whether `parseBasic` accepts the header: `Basic <base64>` of UTF-8 `user:password`, the header at
/// most 2048 characters and the password at most 1024 bytes. The credentials themselves are Bun's.
#[must_use]
pub fn basic_credentials_present(authorization: &str) -> bool {
	if authorization.chars().count() > 2048
		|| authorization
			.get(..5)
			.is_none_or(|scheme| !scheme.eq_ignore_ascii_case("basic"))
	{
		return false;
	}

	let rest = &authorization[5..];
	let encoded = rest.trim_start_matches(js::is_js_whitespace);
	let body = encoded.trim_end_matches('=');

	let valid_shape = encoded.len() < rest.len()
		&& !body.is_empty()
		&& encoded.len() - body.len() <= 2
		&& body
			.bytes()
			.all(|byte| byte.is_ascii_alphanumeric() || byte == b'+' || byte == b'/');

	if !valid_shape {
		return false;
	}

	let Some(decoded) = js::from_base64(encoded, js::Alphabet::Standard) else {
		return false;
	};

	let Ok(text) = String::from_utf8(decoded) else {
		return false;
	};

	text.split_once(':')
		.is_some_and(|(_, password)| password.len() <= 1024)
}

/// Whether the request still carries the legacy `session` cookie, which the app deletes
/// (`Set-Cookie: session=; Path=/; Max-Age=0`, `Secure` over HTTPS).
#[must_use]
pub fn has_legacy_session_cookie(headers: &HeaderMap) -> bool {
	js::header(headers, "cookie")
		.is_some_and(|cookie| cookie_value(&cookie, LEGACY_SESSION_COOKIE).is_some())
}

/// The value of cookie `name` as Astro reads it: the `cookie` package's `parseCookie` (first
/// occurrence wins, spaces and tabs trimmed) and then `decodeURIComponent`, falling back to the raw
/// value when that fails.
#[must_use]
pub fn cookie_value(header: &str, name: &str) -> Option<String> {
	parse_cookie(header, name)
		.map(|raw| decode_uri_component(raw).unwrap_or_else(|| raw.to_owned()))
}

fn slice_trimmed(text: &str, start: usize, end: usize) -> &str {
	text[start..end].trim_matches([' ', '\t'])
}

/// `parseCookie` from the `cookie` package, looking for one name.
fn parse_cookie<'a>(text: &'a str, name: &str) -> Option<&'a str> {
	let len = text.len();

	if len < 2 {
		return None;
	}

	let mut index = 0;

	while index < len {
		let Some(eq) = text[index..].find('=').map(|offset| index + offset) else {
			break;
		};

		let end = text[index..].find(';').map_or(len, |offset| index + offset);

		if eq > end {
			// A pair without `=`: resume after the last `;` before this `=`.
			index = text[..eq].rfind(';').map_or(0, |semicolon| semicolon + 1);
			continue;
		}

		if slice_trimmed(text, index, eq) == name {
			return Some(slice_trimmed(text, eq + 1, end));
		}

		index = end + 1;
	}

	None
}

/// `decodeURIComponent`: `None` where it throws `URIError`.
fn decode_uri_component(value: &str) -> Option<String> {
	if !value.contains('%') {
		return Some(value.to_owned());
	}

	let bytes = value.as_bytes();
	let mut out = String::with_capacity(value.len());
	let mut index = 0;

	let escaped = |at: usize| -> Option<u8> {
		if bytes.get(at) != Some(&b'%') {
			return None;
		}

		let hex = std::str::from_utf8(bytes.get(at + 1..at + 3)?).ok()?;

		u8::from_str_radix(hex, 16)
			.ok()
			.filter(|_| hex.bytes().all(|byte| byte.is_ascii_hexdigit()))
	};

	while index < bytes.len() {
		if bytes[index] != b'%' {
			let c = value[index..].chars().next()?;
			out.push(c);
			index += c.len_utf8();
			continue;
		}

		let lead = escaped(index)?;
		let width = match lead {
			0x00..=0x7F => 1,
			0xC0..=0xDF => 2,
			0xE0..=0xEF => 3,
			0xF0..=0xF7 => 4,
			_ => return None,
		};

		let mut sequence = vec![lead];

		for position in 1..width {
			let continuation = escaped(index + position * 3)?;

			if continuation & 0xC0 != 0x80 {
				return None;
			}

			sequence.push(continuation);
		}

		out.push_str(std::str::from_utf8(&sequence).ok()?);
		index += width * 3;
	}

	Some(out)
}
