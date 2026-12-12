//! Text as JavaScript decodes and compares it.

use std::borrow::Cow;

/// `new TextDecoder().decode(bytes)` (also `Blob.text()`, `Response.text()`): UTF-8 with every
/// malformed sequence replaced by U+FFFD, as WHATWG decodes it, and one leading BOM dropped.
#[must_use]
pub fn decode(bytes: &[u8]) -> Cow<'_, str> {
	let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);

	String::from_utf8_lossy(bytes)
}

/// `text.replace(/^﻿/u, '')`.
#[must_use]
pub fn strip_bom(text: &str) -> &str {
	text.strip_prefix('\u{feff}').unwrap_or(text)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn decodes_like_text_decoder() {
		assert_eq!(decode(b"\xEF\xBB\xBFa"), "a");
		assert_eq!(decode(b"\xEF\xBB\xBF\xEF\xBB\xBFa"), "\u{feff}a");
		assert_eq!(decode(b"a\xF0\x9F\x98"), "a\u{fffd}");
		assert_eq!(decode(b"\xC3\x28"), "\u{fffd}(");
	}
}
