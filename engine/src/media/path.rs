//! How Astro turns a request path into route parameters, for the media routes the engine serves.
//!
//! Astro matches routes against the decoded pathname: `decodeURI`, repeated until the path stops
//! changing (`validateAndDecodePathname`, at most ten rounds). A path it can't decode is the app's
//! business, so these functions return `None` and the engine hands such a request to Bun unchanged.

/// Characters `decodeURI` leaves encoded (ECMAScript's reserved set plus `#`).
const RESERVED: &[u8] = b";/?:@&=+$,#";

fn hex(byte: u8) -> Option<u8> {
	match byte {
		b'0'..=b'9' => Some(byte - b'0'),
		b'a'..=b'f' => Some(byte - b'a' + 10),
		b'A'..=b'F' => Some(byte - b'A' + 10),
		_ => None,
	}
}

fn escaped(bytes: &[u8], at: usize) -> Option<u8> {
	if bytes.get(at) != Some(&b'%') {
		return None;
	}

	Some(hex(*bytes.get(at + 1)?)? << 4 | hex(*bytes.get(at + 2)?)?)
}

/// ECMAScript's `decodeURI`: `None` where it throws a `URIError`.
#[must_use]
pub fn decode_uri(text: &str) -> Option<String> {
	let bytes = text.as_bytes();
	let mut out = String::with_capacity(text.len());
	let mut index = 0;

	while index < bytes.len() {
		if bytes[index] != b'%' {
			let rest = &text[index..];
			let next = rest.find('%').unwrap_or(rest.len());
			out.push_str(&rest[..next]);
			index += next;
			continue;
		}

		let first = escaped(bytes, index)?;

		if first < 0x80 {
			if RESERVED.contains(&first) {
				out.push_str(&text[index..index + 3]);
			} else {
				out.push(char::from(first));
			}

			index += 3;
			continue;
		}

		let length = match first.leading_ones() {
			2 => 2,
			3 => 3,
			4 => 4,
			_ => return None,
		};
		let mut sequence = vec![first];

		for k in 1..length {
			let next = escaped(bytes, index + 3 * k)?;

			if next & 0xC0 != 0x80 {
				return None;
			}

			sequence.push(next);
		}

		// `from_utf8` refuses overlong forms, surrogates and code points past U+10FFFF, as the spec does
		out.push_str(std::str::from_utf8(&sequence).ok()?);
		index += 3 * length;
	}

	Some(out)
}

/// `validateAndDecodePathname`: `decodeURI` until the path stops changing. `None` where Astro would
/// throw (a first decode that fails, or still changing after ten rounds).
#[must_use]
pub fn astro_pathname(raw: &str) -> Option<String> {
	let mut pathname = raw.to_owned();
	let mut decoded = decode_uri(&pathname)?;
	let mut iterations = 0;

	while decoded != pathname {
		if iterations >= 10 {
			return None;
		}

		pathname = decoded;

		match decode_uri(&pathname) {
			Some(next) => decoded = next,
			None => return Some(pathname),
		}

		iterations += 1;
	}

	Some(decoded)
}

/// Whether a route pattern's `.` could fail on `text`: JavaScript's `.` matches no line terminator,
/// so a decoded path holding one matches no route.
fn has_line_terminator(text: &str) -> bool {
	text.contains(['\n', '\r', '\u{2028}', '\u{2029}'])
}

/// The `[...path]` parameter of `/player/proxy/[...path]` for a raw request path, as Astro computes
/// it: the decoded remainder after `/player/proxy/`, less one trailing slash (the route pattern is
/// `^\/player\/proxy(?:\/(.*?))?\/?$`). `None` when the raw path isn't the proxy route's, or when the
/// decision is the app's (decoding fails, or the decoded path matches no route).
#[must_use]
pub fn proxy_path_param(raw: &str) -> Option<String> {
	if raw != "/player/proxy" && !raw.starts_with("/player/proxy/") {
		return None;
	}

	let decoded = astro_pathname(raw)?;

	if has_line_terminator(&decoded) {
		return None;
	}

	let rest = decoded.strip_prefix("/player/proxy")?;
	let rest = rest.strip_prefix('/').unwrap_or(rest);

	Some(rest.strip_suffix('/').unwrap_or(rest).to_owned())
}

/// The decoded segments of a raw path with `count` segments, as `[name]` parameters see them, or
/// `None` when the path has another shape or needs the app to decode it. A trailing slash is allowed.
#[must_use]
pub fn segments(raw: &str, count: usize) -> Option<Vec<String>> {
	let decoded = astro_pathname(raw)?;

	if has_line_terminator(&decoded) {
		return None;
	}

	let trimmed = if decoded.len() > 1 {
		decoded.strip_suffix('/').unwrap_or(&decoded)
	} else {
		&decoded
	};
	let parts: Vec<String> = trimmed
		.strip_prefix('/')?
		.split('/')
		.map(str::to_owned)
		.collect();

	(parts.len() == count && parts.iter().all(|part| !part.is_empty())).then_some(parts)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn decode_uri_keeps_reserved_escapes_and_decodes_the_rest() {
		assert_eq!(
			decode_uri("/a%2Cb%2fc%20d").as_deref(),
			Some("/a%2Cb%2fc d")
		);
		assert_eq!(decode_uri("%C3%A9").as_deref(), Some("é"));
		assert_eq!(decode_uri("%25").as_deref(), Some("%"));
		assert_eq!(decode_uri("%"), None);
		assert_eq!(decode_uri("%zz"), None);
		assert_eq!(decode_uri("%C3"), None);
		assert_eq!(decode_uri("%ED%A0%80"), None, "a surrogate");
		assert_eq!(decode_uri("%C0%80"), None, "an overlong form");
		assert_eq!(decode_uri("%FF"), None);
	}

	#[test]
	fn astro_decodes_until_the_path_stops_changing() {
		assert_eq!(astro_pathname("/%2561").as_deref(), Some("/a"));
		assert_eq!(
			astro_pathname("/%25%3F.pdf").as_deref(),
			Some("/%%3F.pdf"),
			"a later failure keeps what decoded so far"
		);
		let mut deep = "%61".to_owned();

		for _ in 0..12 {
			deep = deep.replace('%', "%25");
		}

		assert_eq!(
			astro_pathname(&format!("/{deep}")),
			None,
			"encoded too many times"
		);
		assert_eq!(astro_pathname("/%"), None);
	}

	#[test]
	fn proxy_param_matches_the_astro_route_pattern() {
		assert_eq!(
			proxy_path_param("/player/proxy/videoplayback").as_deref(),
			Some("videoplayback")
		);
		assert_eq!(
			proxy_path_param("/player/proxy/api/manifest/dash/expire/1/").as_deref(),
			Some("api/manifest/dash/expire/1")
		);
		assert_eq!(proxy_path_param("/player/proxy").as_deref(), Some(""));
		assert_eq!(proxy_path_param("/player/proxy/").as_deref(), Some(""));
		assert_eq!(proxy_path_param("/player/proxy//").as_deref(), Some(""));
		assert_eq!(proxy_path_param("/player/proxy/a//").as_deref(), Some("a/"));
		assert_eq!(
			proxy_path_param("/player/proxy/sp%2Cams").as_deref(),
			Some("sp%2Cams")
		);
		assert_eq!(
			proxy_path_param("/player/proxy/..%5C..").as_deref(),
			Some("..\\..")
		);
		assert_eq!(proxy_path_param("/player/proxyx"), None);
		assert_eq!(proxy_path_param("/player/proxy/%0A"), None);
		assert_eq!(proxy_path_param("/player/proxy/%E0"), None);
	}

	#[test]
	fn segments_need_the_exact_shape() {
		assert_eq!(
			segments("/player/abc/airplay/1/sig/seg.ts", 6),
			Some(
				["player", "abc", "airplay", "1", "sig", "seg.ts"]
					.map(str::to_owned)
					.to_vec()
			)
		);
		assert!(segments("/player/abc/airplay/1/sig/seg.ts/", 6).is_some());
		assert_eq!(segments("/player/abc/airplay/1/seg.ts", 6), None);
		assert_eq!(segments("/player/abc/airplay//sig/seg.ts", 6), None);
	}
}
