//! Access-token verification, ported from `verifyAccess` in `server/auth/tokens.ts`.
//!
//! An access token is a compact HS256 JWT: header `{ alg: "HS256", kid }`, claims `{ sid, sub, iat,
//! exp }`, ten minutes long, keyed by the raw UTF-8 bytes of the secret whose [`kid`](super::secrets::kid)
//! the header names. The app verifies with `jose`'s `jwtVerify` (algorithms `HS256`, 30 s clock
//! tolerance, `sub` and `exp` required) and then requires `sub` and `sid` to be strings.
//! [`AccessVerifier::verify`] runs the same checks in the same order, so the [`AccessRejection`]
//! it returns names the error `jose` would have thrown.
//!
//! Revocation is not checked here: the app keeps revoked session ids in process memory, which the
//! engine can't see. [`identity::resolve`](super::identity::resolve) asks the
//! [`SessionStore`](super::store::SessionStore) instead.

use serde_json::{Map, Value};

use super::crypto;
use super::secrets::{AuthSecrets, kid};
use crate::js;

/// How long an access token lives, in seconds (`ACCESS_TTL_SECONDS`).
pub const ACCESS_TTL_SECONDS: u64 = 10 * 60;

/// How far `exp` and `nbf` may be off, in seconds (`CLOCK_TOLERANCE_SECONDS`).
pub const CLOCK_TOLERANCE_SECONDS: i64 = 30;

/// The claims of a valid access token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccessClaims {
	/// The user id.
	pub sub: String,
	/// The session id.
	pub sid: String,
}

/// Why a token was refused. The app's `verifyAccess` turns all of these into `null`; they are kept
/// apart here for logs and metrics, and [`code`](Self::code) names the matching `jose` error.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccessRejection {
	/// Not a compact JWS, or its header or signature doesn't decode (`ERR_JWS_INVALID`).
	Malformed,
	/// The header marks an extension critical that `jose` doesn't know (`ERR_JOSE_NOT_SUPPORTED`).
	UnsupportedExtension,
	/// `alg` isn't `HS256` (`ERR_JOSE_ALG_NOT_ALLOWED`).
	AlgorithmNotAllowed,
	/// `kid` names none of the configured secrets.
	UnknownKey,
	/// The signature doesn't match (`ERR_JWS_SIGNATURE_VERIFICATION_FAILED`).
	BadSignature,
	/// The payload isn't a JSON object, or isn't base64url-encoded (`ERR_JWT_INVALID`).
	InvalidClaimsSet,
	/// A required claim is missing, a time claim isn't a number, or `nbf` is in the future
	/// (`ERR_JWT_CLAIM_VALIDATION_FAILED`).
	ClaimValidationFailed,
	/// `exp` is past, beyond the tolerance (`ERR_JWT_EXPIRED`).
	Expired,
	/// `sub` or `sid` isn't a string (the app's own check after `jose`).
	InvalidClaimTypes,
	/// The session was revoked (the app's revoked-session set; checked by identity resolution).
	Revoked,
}

impl AccessRejection {
	/// The `jose` error code for this rejection, or the app's own name for the two checks it adds.
	#[must_use]
	pub fn code(self) -> &'static str {
		match self {
			Self::Malformed => "ERR_JWS_INVALID",
			Self::UnsupportedExtension => "ERR_JOSE_NOT_SUPPORTED",
			Self::AlgorithmNotAllowed => "ERR_JOSE_ALG_NOT_ALLOWED",
			Self::UnknownKey => "UNKNOWN_KID",
			Self::BadSignature => "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
			Self::InvalidClaimsSet => "ERR_JWT_INVALID",
			Self::ClaimValidationFailed => "ERR_JWT_CLAIM_VALIDATION_FAILED",
			Self::Expired => "ERR_JWT_EXPIRED",
			Self::InvalidClaimTypes => "INVALID_CLAIMS",
			Self::Revoked => "REVOKED",
		}
	}
}

struct Key {
	kid: String,
	secret: Vec<u8>,
}

/// Verifies access tokens against every configured secret.
pub struct AccessVerifier {
	keys: Vec<Key>,
}

impl std::fmt::Debug for AccessVerifier {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		let kids: Vec<&str> = self.keys.iter().map(|key| key.kid.as_str()).collect();

		f.debug_struct("AccessVerifier")
			.field("kids", &kids)
			.finish()
	}
}

/// `TextDecoder('utf-8', { fatal: true })`: strict UTF-8, one leading byte order mark dropped.
fn strict_utf8(bytes: &[u8]) -> Option<&str> {
	let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);

	std::str::from_utf8(bytes).ok()
}

/// `JSON.parse` of decoded bytes, kept only when it is a plain object.
fn json_object(bytes: &[u8]) -> Option<Map<String, Value>> {
	match serde_json::from_str(strict_utf8(bytes)?) {
		Ok(Value::Object(object)) => Some(object),
		_ => None,
	}
}

/// `validateCrit` and `validateB64` for a compact JWS: whether the payload is base64url-encoded.
fn payload_is_encoded(header: &Map<String, Value>) -> Result<bool, AccessRejection> {
	let Some(crit) = header.get("crit") else {
		return Ok(true);
	};

	let names = match crit {
		Value::Array(names) if !names.is_empty() => names,
		_ => return Err(AccessRejection::Malformed),
	};

	if !names
		.iter()
		.all(|name| name.as_str().is_some_and(|name| !name.is_empty()))
	{
		return Err(AccessRejection::Malformed);
	}

	// `b64` is the only extension `jose` recognizes; it must be present, and protected (it is: a
	// compact JWS has no unprotected header).
	for name in names.iter().filter_map(Value::as_str) {
		if name != "b64" {
			return Err(AccessRejection::UnsupportedExtension);
		}

		if !header.contains_key("b64") {
			return Err(AccessRejection::Malformed);
		}
	}

	match header.get("b64") {
		Some(Value::Bool(encoded)) => Ok(*encoded),
		_ => Err(AccessRejection::Malformed),
	}
}

/// `validateNumericDate`: absent is fine, present must be a number. `JSON.parse` reads every
/// number as a double, so the comparisons use `f64` too.
fn numeric_date(claims: &Map<String, Value>, name: &str) -> Result<Option<f64>, AccessRejection> {
	match claims.get(name) {
		None => Ok(None),
		Some(Value::Number(number)) => number
			.as_f64()
			.map(Some)
			.ok_or(AccessRejection::ClaimValidationFailed),
		Some(_) => Err(AccessRejection::ClaimValidationFailed),
	}
}

impl AccessVerifier {
	/// A verifier that accepts tokens signed with any of `secrets`.
	#[must_use]
	pub fn new(secrets: &AuthSecrets) -> Self {
		let keys = secrets
			.all()
			.iter()
			.map(|secret| Key {
				kid: kid(secret),
				secret: secret.as_bytes().to_vec(),
			})
			.collect();

		Self { keys }
	}

	/// The claims of `jwt` at `now_ms` (milliseconds since the epoch), or why it is refused. Never
	/// reads a database and doesn't check revocation.
	pub fn verify(&self, jwt: &str, now_ms: u64) -> Result<AccessClaims, AccessRejection> {
		let mut segments = jwt.split('.');
		let (Some(encoded_header), Some(encoded_payload), Some(encoded_signature), None) = (
			segments.next(),
			segments.next(),
			segments.next(),
			segments.next(),
		) else {
			return Err(AccessRejection::Malformed);
		};

		let header = js::from_base64(encoded_header, js::Alphabet::Url)
			.and_then(|bytes| json_object(&bytes))
			.ok_or(AccessRejection::Malformed)?;

		let encoded = payload_is_encoded(&header)?;

		match header.get("alg") {
			Some(Value::String(alg)) if alg == "HS256" => {}
			Some(Value::String(alg)) if !alg.is_empty() => {
				return Err(AccessRejection::AlgorithmNotAllowed);
			}
			_ => return Err(AccessRejection::Malformed),
		}

		let key = match header.get("kid") {
			Some(Value::String(wanted)) => self.keys.iter().find(|key| &key.kid == wanted),
			_ => None,
		}
		.ok_or(AccessRejection::UnknownKey)?;

		// The signing input is the segments as sent, and they must be ASCII.
		if !encoded_payload.is_ascii() {
			return Err(AccessRejection::Malformed);
		}

		let signature = js::from_base64(encoded_signature, js::Alphabet::Url)
			.ok_or(AccessRejection::Malformed)?;
		let input = &jwt.as_bytes()[..encoded_header.len() + 1 + encoded_payload.len()];

		if !crypto::hmac_sha256_verify(&key.secret, input, &signature) {
			return Err(AccessRejection::BadSignature);
		}

		let payload = js::from_base64(encoded_payload, js::Alphabet::Url)
			.ok_or(AccessRejection::Malformed)?;

		// A JWT must not use the unencoded payload option; `jose` only says so once the signature holds.
		if !encoded {
			return Err(AccessRejection::InvalidClaimsSet);
		}

		let claims = json_object(&payload).ok_or(AccessRejection::InvalidClaimsSet)?;

		validate_claims(&claims, now_ms)?;

		match (claims.get("sub"), claims.get("sid")) {
			(Some(Value::String(sub)), Some(Value::String(sid))) => Ok(AccessClaims {
				sub: sub.clone(),
				sid: sid.clone(),
			}),
			_ => Err(AccessRejection::InvalidClaimTypes),
		}
	}
}

/// `validateClaimsSet` with the options `tokens.ts` passes.
fn validate_claims(claims: &Map<String, Value>, now_ms: u64) -> Result<(), AccessRejection> {
	// `jose` checks the required claims in reverse order: `exp`, then `sub`.
	if !claims.contains_key("exp") || !claims.contains_key("sub") {
		return Err(AccessRejection::ClaimValidationFailed);
	}

	#[expect(
		clippy::cast_precision_loss,
		reason = "seconds since the epoch stay far below 2^53, so the conversion is exact"
	)]
	let now = (now_ms / 1000) as f64;
	#[expect(
		clippy::cast_precision_loss,
		reason = "the tolerance is a small constant, exactly representable"
	)]
	let tolerance = CLOCK_TOLERANCE_SECONDS as f64;

	numeric_date(claims, "iat")?;

	if numeric_date(claims, "nbf")?.is_some_and(|nbf| nbf > now + tolerance) {
		return Err(AccessRejection::ClaimValidationFailed);
	}

	match numeric_date(claims, "exp")? {
		Some(exp) if exp <= now - tolerance => Err(AccessRejection::Expired),
		_ => Ok(()),
	}
}
