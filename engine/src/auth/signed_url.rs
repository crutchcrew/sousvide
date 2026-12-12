//! HMAC-signed URLs, ported from `server/auth/signed-urls.ts` and `server/auth/airplay-urls.ts`.
//!
//! A signature is HMAC-SHA-256 (base64url, 43 characters) over `JSON.stringify` of a list of
//! values, with a key derived from each auth secret under a purpose-specific HKDF `info`. A
//! signature verifies when its `exp` is a safe integer in `(now, now + max_ttl]` and any configured
//! secret produced it.

use super::crypto;
use super::secrets::{AuthSecrets, derive_key};
use crate::js;

/// The HKDF `info` of AirPlay receiver URLs.
pub const AIRPLAY_INFO: &str = "sousvide airplay v1";

/// The HKDF `info` of Invidious media URLs.
pub const INVIDIOUS_MEDIA_INFO: &str = "sousvide invidious media v1";

/// The longest an AirPlay receiver URL stays valid, capped by the upstream expiry.
pub const AIRPLAY_MAX_TTL_SECONDS: i64 = 6 * 60 * 60;

/// The longest an Invidious media URL stays valid.
pub const INVIDIOUS_MEDIA_MAX_TTL_SECONDS: i64 = 6 * 60 * 60;

/// One signed value: the app signs strings and integers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignedValue<'a> {
	Str(&'a str),
	Int(i64),
}

/// `JSON.stringify(values)`.
fn stringify(values: &[SignedValue<'_>]) -> String {
	let mut out = String::from("[");

	for (index, value) in values.iter().enumerate() {
		if index > 0 {
			out.push(',');
		}

		match value {
			// `serde_json` escapes exactly what `JSON.stringify` escapes for a well-formed string.
			SignedValue::Str(text) => out.push_str(&serde_json::Value::from(*text).to_string()),
			SignedValue::Int(number) => out.push_str(&number.to_string()),
		}
	}

	out.push(']');
	out
}

/// Signs and verifies one purpose's URLs (`createSigner`).
pub struct UrlSigner {
	keys: Vec<[u8; 32]>,
	max_ttl_seconds: i64,
}

impl std::fmt::Debug for UrlSigner {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("UrlSigner")
			.field("keys", &self.keys.len())
			.field("max_ttl_seconds", &self.max_ttl_seconds)
			.finish()
	}
}

fn is_signature(signature: &str) -> bool {
	signature.len() == 43
		&& signature
			.bytes()
			.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

impl UrlSigner {
	#[must_use]
	pub fn new(secrets: &AuthSecrets, info: &str, max_ttl_seconds: i64) -> Self {
		let keys = secrets
			.all()
			.iter()
			.map(|secret| derive_key(secret, info))
			.collect();

		Self {
			keys,
			max_ttl_seconds,
		}
	}

	/// The first secret's key, which [`sign`](Self::sign) signs with, ready to sign many inputs.
	pub(crate) fn signing_key(&self) -> Option<crypto::HmacKey> {
		self.keys.first().and_then(|key| crypto::HmacKey::new(key))
	}

	/// The signature of `values` with the first secret.
	#[must_use]
	pub fn sign(&self, values: &[SignedValue<'_>]) -> String {
		let input = stringify(values);

		self.keys.first().map_or_else(String::new, |key| {
			js::to_base64url(&crypto::hmac_sha256(key, input.as_bytes()))
		})
	}

	/// Whether `signature` signs `values` with any secret, for an `exp` (unix seconds, as the
	/// JavaScript number it was parsed into) inside `(now_s, now_s + max_ttl]`. `values` normally
	/// carries `exp` too; see [`exp_value`].
	#[must_use]
	pub fn verify(
		&self,
		exp: f64,
		values: &[SignedValue<'_>],
		signature: &str,
		now_s: i64,
	) -> bool {
		#[expect(
			clippy::cast_precision_loss,
			reason = "seconds and the TTL stay far below 2^53, so the conversions are exact"
		)]
		let (now, ttl) = (now_s as f64, self.max_ttl_seconds as f64);

		if !js::is_safe_integer(exp) || exp <= now || exp > now + ttl || !is_signature(signature) {
			return false;
		}

		let input = stringify(values);
		let mut valid = false;

		for key in &self.keys {
			let expected = js::to_base64url(&crypto::hmac_sha256(key, input.as_bytes()));
			valid |= crypto::constant_time_eq(signature, &expected);
		}

		valid
	}
}

/// A safe-integer `exp` as the value it signs (`-0` serializes as `0`), or `None` for any other number.
#[must_use]
pub fn exp_value(exp: f64) -> Option<i64> {
	#[expect(
		clippy::cast_possible_truncation,
		reason = "a safe integer converts exactly"
	)]
	js::is_safe_integer(exp).then_some(exp as i64)
}

/// The names an AirPlay URL may serve.
pub const AIRPLAY_NAMES: [&str; 6] = [
	"master.m3u8",
	"media.m3u8",
	"seg.ts",
	"seg.mp4",
	"seg.m4s",
	"seg.bin",
];

/// What an AirPlay receiver URL signs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AirplayClaims {
	pub video_id: String,
	pub exp: i64,
	/// One of [`AIRPLAY_NAMES`].
	pub name: String,
	pub upstream: String,
}

impl AirplayClaims {
	fn values(&self) -> [SignedValue<'_>; 5] {
		[
			SignedValue::Str("v1"),
			SignedValue::Str(&self.video_id),
			SignedValue::Int(self.exp),
			SignedValue::Str(&self.name),
			SignedValue::Str(&self.upstream),
		]
	}
}

/// AirPlay receiver URLs (`createAirplayUrls`): verified without a browser cookie or ticket.
#[derive(Debug)]
pub struct AirplayUrls {
	signer: UrlSigner,
}

impl AirplayUrls {
	#[must_use]
	pub fn new(secrets: &AuthSecrets) -> Self {
		Self {
			signer: UrlSigner::new(secrets, AIRPLAY_INFO, AIRPLAY_MAX_TTL_SECONDS),
		}
	}

	/// The signature for `claims`; the caller has already clamped `exp`.
	#[must_use]
	pub fn sign(&self, claims: &AirplayClaims) -> String {
		self.signer.sign(&claims.values())
	}

	/// True for an unexpired signature made with any configured secret.
	#[must_use]
	pub fn verify(&self, claims: &AirplayClaims, signature: &str, now_ms: u64) -> bool {
		let now = i64::try_from(now_ms / 1000).unwrap_or(i64::MAX);

		#[expect(
			clippy::cast_precision_loss,
			reason = "the route only accepts twelve-digit expiries, far below 2^53"
		)]
		let exp = claims.exp as f64;

		self.signer.verify(exp, &claims.values(), signature, now)
	}
}

/// `airplayPath`: the receiver URL's path for signed claims.
#[must_use]
pub fn airplay_path(claims: &AirplayClaims, signature: &str) -> String {
	format!(
		"/player/{}/airplay/{}/{}/{}?u={}",
		claims.video_id,
		claims.exp,
		signature,
		claims.name,
		js::encode_uri_component(&claims.upstream)
	)
}
