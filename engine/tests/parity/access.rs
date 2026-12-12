use std::collections::HashMap;

use http::{HeaderMap, HeaderValue};
use serde::Deserialize;
use sousvide_engine::auth::access::AccessVerifier;
use sousvide_engine::auth::identity::{Credential, IdentityResolver, Resolution};
use sousvide_engine::auth::secrets::kid;
use sousvide_engine::auth::store::{MemorySessionStore, Role, SessionStore, UserRecord};

use crate::{TestResult, fixture, keyset};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Fixture {
	keysets: HashMap<String, Vec<String>>,
	kids: HashMap<String, String>,
	revoked_sessions: Vec<String>,
	cases: Vec<Case>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
	name: String,
	keyset: String,
	now_ms: u64,
	token: String,
	claims: Option<Claims>,
	reason: String,
}

#[derive(Deserialize)]
struct Claims {
	sub: String,
	sid: String,
}

/// Cases where `serde_json` refuses JSON that `JSON.parse` accepts: a number beyond the double range
/// (`1e400`, which JavaScript reads as `Infinity`) and a lone UTF-16 surrogate escape. Both need a
/// payload signed with the instance's own secret, which only ever signs `{ sid, sub, iat, exp }`
/// with plain values, so the difference can't be reached; the engine refuses where Bun accepts.
const UNREACHABLE_JSON: [&str; 2] = [
	"exp out of the double range",
	"payload with a lone surrogate escape in an extra claim",
];

fn store(fixture: &Fixture) -> MemorySessionStore {
	let store = MemorySessionStore::new();

	for session in &fixture.revoked_sessions {
		store.revoke_session(session);
	}

	for claims in fixture.cases.iter().filter_map(|case| case.claims.as_ref()) {
		store.add_user(UserRecord {
			id: claims.sub.clone(),
			role: Role::User,
		});
	}

	store
}

#[test]
fn key_ids_match() -> TestResult {
	let fixture: Fixture = fixture("access-tokens")?;

	for (secret, expected) in &fixture.kids {
		assert_eq!(&kid(secret), expected);
	}

	Ok(())
}

#[test]
fn verification_matches_jose() -> TestResult {
	let fixture: Fixture = fixture("access-tokens")?;
	let store = store(&fixture);

	for case in &fixture.cases {
		let verifier = AccessVerifier::new(&keyset(&fixture.keysets, &case.keyset)?);
		let outcome = verifier.verify(&case.token, case.now_ms);

		let reason = match &outcome {
			Ok(claims) if store.is_session_revoked(&claims.sid) => "REVOKED",
			Ok(_) => "OK",
			Err(rejection) => rejection.code(),
		};

		if UNREACHABLE_JSON.contains(&case.name.as_str()) {
			assert_eq!(
				(case.reason.as_str(), reason),
				("OK", "ERR_JWT_INVALID"),
				"{}",
				case.name
			);
			continue;
		}

		assert_eq!(reason, case.reason, "{}", case.name);

		if let (Ok(claims), Some(expected)) = (&outcome, &case.claims) {
			assert_eq!(
				(&claims.sub, &claims.sid),
				(&expected.sub, &expected.sid),
				"{}",
				case.name
			);
		}
	}

	Ok(())
}

/// The same tokens through identity resolution, as a bearer and as a cookie.
#[test]
fn resolution_signs_in_exactly_the_valid_tokens() -> TestResult {
	let fixture: Fixture = fixture("access-tokens")?;
	let store = store(&fixture);

	for case in fixture
		.cases
		.iter()
		.filter(|case| !UNREACHABLE_JSON.contains(&case.name.as_str()))
	{
		let resolver = IdentityResolver::new(
			AccessVerifier::new(&keyset(&fixture.keysets, &case.keyset)?),
			true,
			true,
		);
		let Ok(bearer) = HeaderValue::from_str(&format!("Bearer {}", case.token)) else {
			continue;
		};

		let mut headers = HeaderMap::new();
		headers.insert("authorization", bearer);
		let resolution =
			resolver.resolve("/player/proxy/videoplayback", &headers, &store, case.now_ms);
		let signed_in = matches!(
			&resolution,
			Resolution::SignedIn(identity) if identity.credential == Credential::Bearer
		);

		// A bearer header without a token (the empty case) or with whitespace inside never verifies.
		let expected = case.reason == "OK" && !case.token.contains(' ');
		assert_eq!(signed_in, expected, "bearer {}", case.name);

		let mut headers = HeaderMap::new();
		headers.insert(
			"cookie",
			HeaderValue::from_str(&format!("__Host-at={}", case.token))?,
		);
		let resolution =
			resolver.resolve("/player/proxy/videoplayback", &headers, &store, case.now_ms);
		let signed_in = matches!(&resolution, Resolution::SignedIn(_));
		assert_eq!(signed_in, case.reason == "OK", "cookie {}", case.name);
	}

	Ok(())
}
