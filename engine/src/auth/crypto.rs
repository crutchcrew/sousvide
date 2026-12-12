//! The primitives the TypeScript side gets from Bun's `CryptoHasher` and WebCrypto.

use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

type HmacSha256 = Hmac<Sha256>;

/// `new CryptoHasher('sha256', key).update(data).digest()`.
pub(crate) fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
	// HMAC takes a key of any length, so construction can't fail; an empty MAC is never valid.
	let Ok(mut mac) = HmacSha256::new_from_slice(key) else {
		return [0; 32];
	};

	mac.update(data);

	mac.finalize().into_bytes().into()
}

/// An HMAC-SHA-256 key with its padded blocks hashed once, for signing many messages: each
/// [`sign`](Self::sign) gives what [`hmac_sha256`] gives for the same key.
#[derive(Clone)]
pub(crate) struct HmacKey(HmacSha256);

impl HmacKey {
	pub(crate) fn new(key: &[u8]) -> Option<Self> {
		HmacSha256::new_from_slice(key).ok().map(Self)
	}

	pub(crate) fn sign(&self, data: &[u8]) -> [u8; 32] {
		let mut mac = self.0.clone();
		mac.update(data);

		mac.finalize().into_bytes().into()
	}
}

/// Checks an HMAC-SHA-256 tag in constant time.
pub(crate) fn hmac_sha256_verify(key: &[u8], data: &[u8], tag: &[u8]) -> bool {
	let Ok(mut mac) = HmacSha256::new_from_slice(key) else {
		return false;
	};

	mac.update(data);

	mac.verify_slice(tag).is_ok()
}

pub(crate) fn sha256(data: &[u8]) -> [u8; 32] {
	Sha256::digest(data).into()
}

/// `new CryptoHasher('sha256').update(value).digest('hex')`.
pub(crate) fn sha256_hex(value: &str) -> String {
	hex(&sha256(value.as_bytes()))
}

pub(crate) fn hex(bytes: &[u8]) -> String {
	const DIGITS: &[u8; 16] = b"0123456789abcdef";

	let mut out = String::with_capacity(bytes.len() * 2);

	for byte in bytes {
		out.push(char::from(DIGITS[usize::from(byte >> 4)]));
		out.push(char::from(DIGITS[usize::from(byte & 0x0F)]));
	}

	out
}

/// `deriveKey` in `secrets.ts`: HKDF-SHA-256 with an empty salt, 32 bytes.
pub(crate) fn hkdf_sha256(secret: &str, info: &str) -> [u8; 32] {
	let mut key = [0_u8; 32];
	// 32 bytes is far below HKDF-SHA-256's 8160-byte limit, so expansion can't fail.
	let _ =
		hkdf::Hkdf::<Sha256>::new(Some(&[]), secret.as_bytes()).expand(info.as_bytes(), &mut key);

	key
}

/// `constantTimeEqual` in `server/http.ts`: compares SHA-256 digests of both strings, so neither the
/// position of the first difference nor the lengths leak.
pub(crate) fn constant_time_eq(a: &str, b: &str) -> bool {
	sha256(a.as_bytes()).ct_eq(&sha256(b.as_bytes())).into()
}
