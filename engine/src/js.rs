//! JavaScript semantics the ports depend on: `String.prototype.trim`, UTF-16 lengths, `Number()`,
//! how a header reads as a JS string, and `Uint8Array.fromBase64` in its default ("loose") mode.

use http::HeaderMap;

/// Whether `c` is whitespace to `String.prototype.trim` and to `\s` in a `u`-flag regex: ECMAScript's
/// `WhiteSpace` and `LineTerminator`. Unlike Rust's `char::is_whitespace` it includes U+FEFF and
/// excludes U+0085.
pub(crate) fn is_js_whitespace(c: char) -> bool {
	matches!(
		c,
		'\t' | '\n' | '\u{B}' | '\u{C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
			..='\u{200A}'
				| '\u{2028}'
				| '\u{2029}'
				| '\u{202F}'
				| '\u{205F}'
				| '\u{3000}'
				| '\u{FEFF}'
	)
}

/// `String.prototype.trim`.
pub(crate) fn trim(value: &str) -> &str {
	value.trim_matches(is_js_whitespace)
}

/// `String.prototype.length`: UTF-16 code units, which is what the app's length rules count.
pub(crate) fn utf16_len(value: &str) -> usize {
	value.chars().map(char::len_utf16).sum()
}

/// A header value as the app reads it: each byte one character (Latin-1), several values of one
/// name joined with `, ` (`; ` for `Cookie`), as `Headers.get` does in Bun.
pub(crate) fn header(headers: &HeaderMap, name: &str) -> Option<String> {
	let separator = if name.eq_ignore_ascii_case("cookie") {
		"; "
	} else {
		", "
	};
	let mut joined: Option<String> = None;

	for value in headers.get_all(name) {
		let text: String = value.as_bytes().iter().copied().map(char::from).collect();

		match joined.as_mut() {
			Some(existing) => {
				existing.push_str(separator);
				existing.push_str(&text);
			}
			None => joined = Some(text),
		}
	}

	joined
}

/// `Number(value)` for a string: the decimal, hex, octal and binary literals and `Infinity`, after
/// trimming; the empty string is 0, anything else is `NaN`.
pub(crate) fn number(value: &str) -> f64 {
	let text = trim(value);

	if text.is_empty() {
		return 0.0;
	}

	for (prefix, radix) in [
		("0x", 16),
		("0X", 16),
		("0o", 8),
		("0O", 8),
		("0b", 2),
		("0B", 2),
	] {
		if let Some(digits) = text.strip_prefix(prefix) {
			return radix_integer(digits, radix);
		}
	}

	let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);

	if unsigned == "Infinity" {
		return if text.starts_with('-') {
			f64::NEG_INFINITY
		} else {
			f64::INFINITY
		};
	}

	if !is_decimal_literal(unsigned) {
		return f64::NAN;
	}

	text.parse::<f64>().unwrap_or(f64::NAN)
}

fn radix_integer(digits: &str, radix: u32) -> f64 {
	if digits.is_empty() {
		return f64::NAN;
	}

	let mut total = 0.0_f64;

	for c in digits.chars() {
		let Some(digit) = c.to_digit(radix) else {
			return f64::NAN;
		};

		total = total * f64::from(radix) + f64::from(digit);
	}

	total
}

/// `StrUnsignedDecimalLiteral`: digits with an optional fraction and exponent, at least one digit
/// in the mantissa.
fn is_decimal_literal(text: &str) -> bool {
	let (mantissa, exponent) = match text.find(['e', 'E']) {
		Some(index) => (&text[..index], Some(&text[index + 1..])),
		None => (text, None),
	};

	let (whole, fraction) = match mantissa.split_once('.') {
		Some((whole, fraction)) => (whole, fraction),
		None => (mantissa, ""),
	};

	let digits = |part: &str| part.bytes().all(|byte| byte.is_ascii_digit());

	if !(digits(whole) && digits(fraction)) || whole.len() + fraction.len() == 0 {
		return false;
	}

	exponent.is_none_or(|exponent| {
		let unsigned = exponent.strip_prefix(['+', '-']).unwrap_or(exponent);
		!unsigned.is_empty() && digits(unsigned)
	})
}

/// `Number.isSafeInteger`.
#[expect(
	clippy::float_cmp,
	reason = "an integral double equals its truncation exactly"
)]
pub(crate) fn is_safe_integer(value: f64) -> bool {
	const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

	value.is_finite() && value.trunc() == value && value.abs() <= MAX_SAFE
}

/// The alphabet a base64 decode accepts.
#[derive(Clone, Copy)]
pub(crate) enum Alphabet {
	Standard,
	Url,
}

fn sextet(byte: u8, alphabet: Alphabet) -> Option<u8> {
	match (byte, alphabet) {
		(b'A'..=b'Z', _) => Some(byte - b'A'),
		(b'a'..=b'z', _) => Some(byte - b'a' + 26),
		(b'0'..=b'9', _) => Some(byte - b'0' + 52),
		(b'+', Alphabet::Standard) | (b'-', Alphabet::Url) => Some(62),
		(b'/', Alphabet::Standard) | (b'_', Alphabet::Url) => Some(63),
		_ => None,
	}
}

/// `Uint8Array.fromBase64(value, { alphabet })` with its default `lastChunkHandling: "loose"`: ASCII
/// whitespace is skipped, padding is optional but must be complete when present, a final chunk of
/// two or three characters decodes partially and its unused bits are ignored. `None` where it throws.
pub(crate) fn from_base64(value: &str, alphabet: Alphabet) -> Option<Vec<u8>> {
	let mut out = Vec::with_capacity(value.len() / 4 * 3 + 2);
	let mut chunk = [0_u8; 4];
	let mut filled = 0;
	let mut bytes = value
		.bytes()
		.filter(|byte| !matches!(byte, b'\t' | b'\n' | b'\x0C' | b'\r' | b' '));

	while let Some(byte) = bytes.next() {
		if byte == b'=' {
			// A padded chunk: two characters take `==`, three take `=`, and nothing may follow.
			let needed = match filled {
				2 => 1,
				3 => 0,
				_ => return None,
			};

			for _ in 0..needed {
				if bytes.next() != Some(b'=') {
					return None;
				}
			}

			if bytes.next().is_some() {
				return None;
			}

			push_partial(&mut out, chunk, filled);

			return Some(out);
		}

		chunk[filled] = sextet(byte, alphabet)?;
		filled += 1;

		if filled == 4 {
			out.push((chunk[0] << 2) | (chunk[1] >> 4));
			out.push((chunk[1] << 4) | (chunk[2] >> 2));
			out.push((chunk[2] << 6) | chunk[3]);
			filled = 0;
		}
	}

	match filled {
		0 => {}
		1 => return None,
		_ => push_partial(&mut out, chunk, filled),
	}

	Some(out)
}

fn push_partial(out: &mut Vec<u8>, chunk: [u8; 4], filled: usize) {
	out.push((chunk[0] << 2) | (chunk[1] >> 4));

	if filled == 3 {
		out.push((chunk[1] << 4) | (chunk[2] >> 2));
	}
}

/// `toBase64({ alphabet: 'base64url', omitPadding: true })`, also what Bun's `digest('base64url')` returns.
pub(crate) fn to_base64url(bytes: &[u8]) -> String {
	use base64::Engine as _;

	base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// `encodeURIComponent`.
pub(crate) fn encode_uri_component(value: &str) -> String {
	use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};

	// Everything but `A-Z a-z 0-9 - _ . ! ~ * ' ( )`.
	const COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
		.remove(b'-')
		.remove(b'_')
		.remove(b'.')
		.remove(b'!')
		.remove(b'~')
		.remove(b'*')
		.remove(b'\'')
		.remove(b'(')
		.remove(b')');

	utf8_percent_encode(value, COMPONENT).to_string()
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn trims_like_javascript() {
		assert_eq!(trim("\u{FEFF}\u{3000} a \n"), "a");
		assert_eq!(trim("\u{85}a"), "\u{85}a");
		assert_eq!(utf16_len("\u{1F600}é"), 3);
	}

	#[test]
	fn converts_strings_like_number() {
		assert!(number("abc").is_nan());
		assert!(number("1e").is_nan());
		assert!(number(".").is_nan());
		assert!(number("0x").is_nan());
		assert!(number("+0x10").is_nan());
		assert!(number("inf").is_nan());
		assert!(number("NaN").is_nan());
		assert_eq!(number(""), 0.0);
		assert_eq!(number("  42\n"), 42.0);
		assert_eq!(number("0x1F"), 31.0);
		assert_eq!(number("0b101"), 5.0);
		assert_eq!(number("0o17"), 15.0);
		assert_eq!(number("+5"), 5.0);
		assert_eq!(number("1.5e3"), 1500.0);
		assert_eq!(number(".5"), 0.5);
		assert_eq!(number("5."), 5.0);
		assert_eq!(number("-Infinity"), f64::NEG_INFINITY);
		assert!(is_safe_integer(number("-0")));
		assert!(!is_safe_integer(9_007_199_254_740_992.0));
	}

	#[test]
	fn decodes_base64_loosely() {
		let decode = |value: &str| from_base64(value, Alphabet::Url);

		// The cases probed against Bun's `Uint8Array.fromBase64`.
		assert_eq!(decode("YWJj"), Some(b"abc".to_vec()));
		assert_eq!(decode("YWJj="), None);
		assert_eq!(decode("YWI"), Some(b"ab".to_vec()));
		assert_eq!(decode("YWI="), Some(b"ab".to_vec()));
		assert_eq!(decode("YWJ"), Some(b"ab".to_vec()));
		assert_eq!(decode("YQ"), Some(b"a".to_vec()));
		assert_eq!(decode("YR"), Some(b"a".to_vec()));
		assert_eq!(decode("Y"), None);
		assert_eq!(decode("YW Jj"), Some(b"abc".to_vec()));
		assert_eq!(decode("YW+j"), None);
		assert_eq!(decode("YW-j"), Some(vec![97, 111, 163]));
		assert_eq!(decode("YQ=="), Some(b"a".to_vec()));
		assert_eq!(decode("YQ="), None);
		assert_eq!(decode("YQ==YQ"), None);
		assert_eq!(decode(""), Some(Vec::new()));
		assert_eq!(
			from_base64("YW+j", Alphabet::Standard),
			Some(vec![97, 111, 163])
		);
	}

	#[test]
	fn encodes_uri_components() {
		assert_eq!(
			encode_uri_component("a b/c?d=é&!'()*~"),
			"a%20b%2Fc%3Fd%3D%C3%A9%26!'()*~"
		);
	}
}
