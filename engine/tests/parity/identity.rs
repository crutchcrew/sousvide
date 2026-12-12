use std::error::Error;

use http::{HeaderMap, HeaderValue};
use serde::Deserialize;
use serde_json::Value;
use sousvide_engine::auth::access::{AccessRejection, AccessVerifier};
use sousvide_engine::auth::identity::{
	API_TOKEN_IDLE_MS, Credential, Deferral, IdentityResolver, Rejected, Resolution, Why,
	api_token_hash, basic_credentials_present, bearer_challenge, bearer_token, cookie_names,
	cookie_value, has_legacy_session_cookie, invidious_bearer_token, is_bearer_path,
	is_compat_path, sid_cookie,
};
use sousvide_engine::auth::store::{ApiTokenRecord, MemorySessionStore, Role, UserRecord};

use crate::{TestResult, fixture, keyset};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Fixture {
	paths: Vec<PathCase>,
	authorizations: Vec<AuthorizationCase>,
	cookies: Vec<CookieCase>,
	api_tokens: Vec<ApiTokenCase>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PathCase {
	path: String,
	is_bearer_path: bool,
	is_compat_path: bool,
	is_compat_path_disabled: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthorizationCase {
	authorization: Option<String>,
	bearer_token: Option<String>,
	compat_bearer: bool,
	compat_token: String,
	basic: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CookieCase {
	cookie: Option<String>,
	at: Option<String>,
	rt: Option<String>,
	host_at: Option<String>,
	has_session: bool,
	sid: Option<String>,
}

#[derive(Deserialize)]
struct ApiTokenCase {
	token: String,
	hash: String,
}

/// What an HTTP parser hands over: the value without leading or trailing spaces and tabs, as `Request`
/// normalizes it in the app.
fn wire(value: &str) -> &str {
	value.trim_matches([' ', '\t'])
}

/// A header map holding `value` as Latin-1 bytes, the way the engine reads header values.
fn headers(pairs: &[(&'static str, &str)]) -> Result<HeaderMap, Box<dyn Error>> {
	let mut map = HeaderMap::new();

	for (name, value) in pairs {
		let bytes = value
			.chars()
			.map(u8::try_from)
			.collect::<Result<Vec<u8>, _>>()?;
		map.append(*name, HeaderValue::from_bytes(&bytes)?);
	}

	Ok(map)
}

#[test]
fn paths_classify_like_the_app() -> TestResult {
	let fixture: Fixture = fixture("identity")?;

	for case in &fixture.paths {
		assert_eq!(
			is_bearer_path(&case.path, true),
			case.is_bearer_path,
			"bearer {}",
			case.path
		);
		assert_eq!(
			is_compat_path(&case.path, true),
			case.is_compat_path,
			"compat {}",
			case.path
		);
		assert_eq!(
			is_compat_path(&case.path, false),
			case.is_compat_path_disabled,
			"disabled {}",
			case.path
		);
	}

	Ok(())
}

#[test]
fn authorization_headers_parse_like_the_app() -> TestResult {
	let fixture: Fixture = fixture("identity")?;

	for case in &fixture.authorizations {
		let raw = case.authorization.as_deref();
		assert_eq!(
			bearer_token(raw.map(wire)),
			case.bearer_token,
			"bearer {raw:?}"
		);

		let compat = case.compat_bearer.then(|| case.compat_token.clone());
		assert_eq!(
			invidious_bearer_token(raw.unwrap_or("")),
			compat,
			"compat {raw:?}"
		);
		assert_eq!(
			basic_credentials_present(raw.unwrap_or("")),
			case.basic.is_some(),
			"basic {raw:?}"
		);
	}

	Ok(())
}

#[test]
fn cookies_parse_like_astro() -> TestResult {
	let fixture: Fixture = fixture("identity")?;

	for case in &fixture.cookies {
		let cookie = case.cookie.as_deref().map_or("", wire);
		assert_eq!(cookie_value(cookie, "at"), case.at, "at {cookie:?}");
		assert_eq!(cookie_value(cookie, "rt"), case.rt, "rt {cookie:?}");
		assert_eq!(
			cookie_value(cookie, "__Host-at"),
			case.host_at,
			"__Host-at {cookie:?}"
		);
		assert_eq!(sid_cookie(cookie), case.sid, "SID {cookie:?}");

		let map = match &case.cookie {
			Some(value) => headers(&[("cookie", wire(value))])?,
			None => HeaderMap::new(),
		};
		assert_eq!(
			has_legacy_session_cookie(&map),
			case.has_session,
			"session {cookie:?}"
		);
	}

	Ok(())
}

#[test]
fn api_token_hashes_match() -> TestResult {
	let fixture: Fixture = fixture("identity")?;

	for case in &fixture.api_tokens {
		assert_eq!(api_token_hash(&case.token), case.hash);
	}

	Ok(())
}

// End to end through the resolver, with a token the app's own token service signed.

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tokens {
	keysets: std::collections::HashMap<String, Vec<String>>,
	cases: Vec<TokenCase>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TokenCase {
	name: String,
	now_ms: u64,
	token: String,
	claims: Option<Claims>,
}

#[derive(Deserialize)]
struct Claims {
	sub: String,
	sid: String,
}

const API_TOKEN: &str = "svt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

struct World {
	resolver: IdentityResolver,
	store: MemorySessionStore,
	token: String,
	sub: String,
	sid: String,
	now_ms: u64,
}

fn world(https: bool) -> Result<World, Box<dyn Error>> {
	let tokens: Tokens = fixture("access-tokens")?;
	let case = tokens
		.cases
		.iter()
		.find(|case| case.name == "signed by the service")
		.ok_or("no service token")?;
	let claims = case.claims.as_ref().ok_or("no claims")?;
	let resolver = IdentityResolver::new(
		AccessVerifier::new(&keyset(&tokens.keysets, "primary")?),
		https,
		true,
	);
	let store = MemorySessionStore::new();
	store.add_user(UserRecord {
		id: claims.sub.clone(),
		role: Role::User,
	});

	Ok(World {
		resolver,
		store,
		token: case.token.clone(),
		sub: claims.sub.clone(),
		sid: claims.sid.clone(),
		now_ms: case.now_ms,
	})
}

impl World {
	fn resolve(
		&self,
		path: &str,
		pairs: &[(&'static str, &str)],
	) -> Result<Resolution, Box<dyn Error>> {
		Ok(self
			.resolver
			.resolve(path, &headers(pairs)?, &self.store, self.now_ms))
	}

	fn add_api_token(&self, last_used_at_ms: i64, expires_at_ms: Option<i64>, revoked: bool) {
		self.store.add_api_token(
			&api_token_hash(API_TOKEN),
			ApiTokenRecord {
				id: "token-1".to_owned(),
				user_id: self.sub.clone(),
				scopes: vec!["read".to_owned()],
				last_used_at_ms,
				expires_at_ms,
				revoked,
			},
		);
	}

	fn now(&self) -> i64 {
		i64::try_from(self.now_ms).unwrap_or(i64::MAX)
	}
}

fn signed_in_as(resolution: &Resolution, sub: &str, credential: &Credential) -> bool {
	matches!(resolution, Resolution::SignedIn(identity) if identity.user.id == sub && &identity.credential == credential)
}

#[test]
fn a_bearer_token_signs_in_on_bearer_paths_only() -> TestResult {
	let world = world(true)?;
	let bearer = format!("Bearer {}", world.token);

	let resolution = world.resolve("/api/library", &[("authorization", &bearer)])?;
	assert!(signed_in_as(&resolution, &world.sub, &Credential::Bearer));

	if let Resolution::SignedIn(identity) = &resolution {
		assert_eq!(identity.session_id.as_deref(), Some(world.sid.as_str()));
	}

	// Pages ignore the header and read the cookie.
	let resolution = world.resolve("/watch", &[("authorization", &bearer)])?;
	assert_eq!(resolution, Resolution::Anonymous { rejected: None });

	Ok(())
}

#[test]
fn a_bad_bearer_token_never_falls_back_to_the_cookie() -> TestResult {
	let world = world(true)?;
	let cookie = format!("__Host-at={}", world.token);

	let resolution = world.resolve(
		"/api/library",
		&[("authorization", "Bearer nope"), ("cookie", &cookie)],
	)?;
	assert_eq!(
		resolution,
		Resolution::Anonymous {
			rejected: Some(Rejected::Bearer(Why::Token(AccessRejection::Malformed)))
		}
	);

	let resolution = world.resolve(
		"/api/library",
		&[("authorization", "Bearer"), ("cookie", &cookie)],
	)?;
	assert_eq!(
		resolution,
		Resolution::Anonymous {
			rejected: Some(Rejected::Bearer(Why::EmptyToken))
		}
	);

	// Not a bearer header: the cookie applies.
	let resolution = world.resolve(
		"/api/library",
		&[("authorization", "Bearer a b"), ("cookie", &cookie)],
	)?;
	assert!(signed_in_as(&resolution, &world.sub, &Credential::Cookie));

	Ok(())
}

#[test]
fn the_cookie_name_follows_https() -> TestResult {
	assert_eq!(cookie_names(true), ("__Host-at", "__Host-rt"));
	assert_eq!(cookie_names(false), ("at", "rt"));

	let secure = world(true)?;
	let plain = world(false)?;
	let host_cookie = format!("__Host-at={}", secure.token);
	let plain_cookie = format!("at={}", secure.token);

	assert!(signed_in_as(
		&secure.resolve("/watch", &[("cookie", &host_cookie)])?,
		&secure.sub,
		&Credential::Cookie
	));
	assert_eq!(
		secure.resolve("/watch", &[("cookie", &plain_cookie)])?,
		Resolution::Anonymous { rejected: None }
	);
	assert!(signed_in_as(
		&plain.resolve("/watch", &[("cookie", &plain_cookie)])?,
		&plain.sub,
		&Credential::Cookie
	));

	Ok(())
}

#[test]
fn revoked_sessions_and_deleted_users_are_anonymous() -> TestResult {
	let world = world(true)?;
	let cookie = format!("__Host-at={}", world.token);
	let bearer = format!("Bearer {}", world.token);

	world.store.remove_user(&world.sub);
	assert_eq!(
		world.resolve("/watch", &[("cookie", &cookie)])?,
		Resolution::Anonymous {
			rejected: Some(Rejected::Cookie(Why::UnknownUser))
		}
	);
	assert_eq!(
		world.resolve("/api/library", &[("authorization", &bearer)])?,
		Resolution::Anonymous {
			rejected: Some(Rejected::Bearer(Why::UnknownUser))
		}
	);

	world.store.add_user(UserRecord {
		id: world.sub.clone(),
		role: Role::Admin,
	});
	world.store.revoke_session(&world.sid);
	assert_eq!(
		world.resolve("/watch", &[("cookie", &cookie)])?,
		Resolution::Anonymous {
			rejected: Some(Rejected::Cookie(Why::Token(AccessRejection::Revoked)))
		}
	);

	Ok(())
}

#[test]
fn a_refresh_cookie_defers_to_the_app() -> TestResult {
	let world = world(true)?;

	let resolution = world.resolve("/watch", &[("cookie", "__Host-rt=refresh")])?;
	assert_eq!(resolution, Resolution::Defer(Deferral::RefreshSession));

	let resolution = world.resolve(
		"/watch",
		&[("cookie", "__Host-at=expired; __Host-rt=refresh")],
	)?;
	assert_eq!(resolution, Resolution::Defer(Deferral::RefreshSession));

	// A valid access cookie needs no refresh; an empty refresh cookie is none.
	let cookie = format!("__Host-at={}; __Host-rt=refresh", world.token);
	assert!(signed_in_as(
		&world.resolve("/watch", &[("cookie", &cookie)])?,
		&world.sub,
		&Credential::Cookie
	));
	assert_eq!(
		world.resolve("/watch", &[("cookie", "__Host-rt=")])?,
		Resolution::Anonymous { rejected: None }
	);

	// Static assets and the sign-in page never read cookies.
	assert_eq!(
		world.resolve("/login", &[("cookie", "__Host-rt=refresh")])?,
		Resolution::Anonymous { rejected: None }
	);

	Ok(())
}

#[test]
fn api_tokens_sign_in_on_compat_paths() -> TestResult {
	let world = world(true)?;
	let bearer = format!("Bearer {API_TOKEN}");
	let sid = format!("SID={API_TOKEN}");
	let credential = Credential::ApiToken {
		id: "token-1".to_owned(),
		scopes: vec!["read".to_owned()],
	};
	let now = world.now();

	// Unknown token: anonymous, and the cookie session is ignored.
	let cookie = format!("__Host-at={}", world.token);
	assert_eq!(
		world.resolve(
			"/api/v1/feed",
			&[("authorization", &bearer), ("cookie", &cookie)]
		)?,
		Resolution::Anonymous {
			rejected: Some(Rejected::ApiToken(Why::ApiToken))
		}
	);

	world.add_api_token(now - 1000, None, false);
	assert!(signed_in_as(
		&world.resolve("/api/v1/feed", &[("authorization", &bearer)])?,
		&world.sub,
		&credential
	));
	assert!(signed_in_as(
		&world.resolve("/api/v1/feed", &[("cookie", &sid)])?,
		&world.sub,
		&credential
	));
	// Used within the hour: no write.
	assert_eq!(world.store.api_token_last_used("token-1"), Some(now - 1000));

	// Used over an hour ago: touched.
	world.add_api_token(now - 3_600_000, None, false);
	world.resolve("/api/v1/feed", &[("authorization", &bearer)])?;
	assert_eq!(world.store.api_token_last_used("token-1"), Some(now));

	// Idle too long, past its expiry, or revoked: refused.
	for (last_used, expires, revoked) in [
		(now - API_TOKEN_IDLE_MS, None, false),
		(now, Some(now), false),
		(now, None, true),
	] {
		world.add_api_token(last_used, expires, revoked);
		assert_eq!(
			world.resolve("/api/v1/feed", &[("authorization", &bearer)])?,
			Resolution::Anonymous {
				rejected: Some(Rejected::ApiToken(Why::ApiToken))
			}
		);
	}

	// Outside the compat paths the API token means nothing.
	world.add_api_token(now, None, false);
	assert_eq!(
		world.resolve("/watch", &[("cookie", &sid)])?,
		Resolution::Anonymous { rejected: None }
	);

	Ok(())
}

#[test]
fn basic_credentials_defer_to_the_app() -> TestResult {
	let world = world(true)?;

	assert_eq!(
		world.resolve(
			"/api/v1/feed",
			&[("authorization", "Basic YWxpY2U6c2VjcmV0")]
		)?,
		Resolution::Defer(Deferral::BasicCredentials)
	);
	// Malformed Basic credentials are no credentials.
	assert_eq!(
		world.resolve("/api/v1/feed", &[("authorization", "Basic !!!")])?,
		Resolution::Anonymous { rejected: None }
	);

	Ok(())
}

#[test]
fn the_bearer_challenge_asks_for_a_refresh() -> TestResult {
	let anonymous_bearer = headers(&[("authorization", "Bearer stale")])?;

	let rejected = r#"Bearer realm="sousvide", error="invalid_token""#;
	let plain = r#"Bearer realm="sousvide""#;

	assert_eq!(
		bearer_challenge("/api/library", &anonymous_bearer, false, true),
		rejected
	);
	assert_eq!(
		bearer_challenge("/api/library", &HeaderMap::new(), false, true),
		plain
	);
	assert_eq!(
		bearer_challenge("/api/library", &anonymous_bearer, true, true),
		plain
	);
	assert_eq!(
		bearer_challenge("/watch", &anonymous_bearer, false, true),
		plain
	);

	Ok(())
}
