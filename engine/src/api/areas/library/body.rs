//! The request bodies of the library routes, read as `parseJson` reads them: `JSON.parse`, then the
//! route's arktype schema with `firstValidationMessage`.
//!
//! The engine's own `Call::json_body` parses with `serde_json`, which refuses what `JSON.parse`
//! takes: a number past `f64` (`1e400` is `Infinity` to JavaScript, and the schemas then say
//! "received Infinity") and a lone surrogate escape. So this module carries a small parser with
//! `JSON.parse`'s rules (lone surrogates become U+FFFD, the one thing a Rust string can't hold).
//!
//! The schema messages were taken from the app's schemas run through arktype: a non-object root is
//! "Invalid input: expected object, received …", the first invalid key in the schema's declaration
//! order is the one reported (arktype's `json` lists optional keys sorted, but it checks them as
//! declared, required and optional alike), and any invalid `privacy` gets `enumType`'s "Invalid
//! option: expected one of …".

use http::StatusCode;

use crate::api::HttpError;

/// A JSON value as `JSON.parse` builds it. Objects keep their keys in first-seen order; a repeated
/// key keeps its first position and its last value.
#[derive(Debug, Clone, PartialEq)]
pub enum Js {
	Null,
	Bool(bool),
	Number(f64),
	String(String),
	Array(Vec<Js>),
	Object(Vec<(String, Js)>),
}

impl Js {
	/// `value[key]` of an object (an array has no named keys).
	#[must_use]
	pub fn get(&self, key: &str) -> Option<&Self> {
		match self {
			Self::Object(entries) => entries
				.iter()
				.find(|(name, _)| name == key)
				.map(|(_, value)| value),
			_ => None,
		}
	}

	/// How arktype names the value's type in "received …".
	fn received(&self) -> &'static str {
		match self {
			Self::Null => "null",
			Self::Bool(_) => "boolean",
			Self::Number(number) if number.is_finite() => "number",
			Self::Number(number) if *number > 0.0 => "Infinity",
			Self::Number(_) => "-Infinity",
			Self::String(_) => "string",
			Self::Array(_) | Self::Object(_) => "object",
		}
	}
}

/// How deep the parser builds values. A container nested deeper is checked with [`Parser::skip`],
/// which keeps no stack frames, and stands as an empty one of its kind: no schema here looks more
/// than two levels in, so what the routes answer is the same, and a body of nested brackets (a
/// 16 KiB `PATCH` holds 8,000) can't overflow the stack building or dropping it.
const MAX_DEPTH: usize = 32;

/// `JSON.parse(text)`; `None` where it throws.
#[must_use]
pub fn parse(text: &str) -> Option<Js> {
	let mut parser = Parser {
		bytes: text.as_bytes(),
		at: 0,
		depth: 0,
	};
	let value = parser.value()?;
	parser.skip_space();

	(parser.at == parser.bytes.len()).then_some(value)
}

struct Parser<'a> {
	bytes: &'a [u8],
	at: usize,
	/// Containers open around the value being read.
	depth: usize,
}

impl Parser<'_> {
	fn peek(&self) -> Option<u8> {
		self.bytes.get(self.at).copied()
	}

	fn skip_space(&mut self) {
		while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
			self.at += 1;
		}
	}

	fn literal(&mut self, word: &[u8], value: Js) -> Option<Js> {
		self.bytes[self.at..].starts_with(word).then(|| {
			self.at += word.len();
			value
		})
	}

	fn value(&mut self) -> Option<Js> {
		self.skip_space();

		match self.peek()? {
			b'n' => self.literal(b"null", Js::Null),
			b't' => self.literal(b"true", Js::Bool(true)),
			b'f' => self.literal(b"false", Js::Bool(false)),
			b'"' => self.string().map(Js::String),
			b'[' | b'{' if self.depth >= MAX_DEPTH => self.skip(),
			b'[' => self.nested(Self::array),
			b'{' => self.nested(Self::object),
			b'-' | b'0'..=b'9' => self.number(),
			_ => None,
		}
	}

	fn digits(&mut self) -> usize {
		let start = self.at;

		while self.peek().is_some_and(|byte| byte.is_ascii_digit()) {
			self.at += 1;
		}

		self.at - start
	}

	fn number(&mut self) -> Option<Js> {
		let start = self.at;

		if self.peek() == Some(b'-') {
			self.at += 1;
		}

		match self.peek()? {
			b'0' => self.at += 1,
			b'1'..=b'9' => {
				self.digits();
			}
			_ => return None,
		}

		if self.peek() == Some(b'.') {
			self.at += 1;

			if self.digits() == 0 {
				return None;
			}
		}

		if matches!(self.peek(), Some(b'e' | b'E')) {
			self.at += 1;

			if matches!(self.peek(), Some(b'+' | b'-')) {
				self.at += 1;
			}

			if self.digits() == 0 {
				return None;
			}
		}

		// Correctly rounded, and past the range it is ±Infinity, as in JavaScript
		std::str::from_utf8(&self.bytes[start..self.at])
			.ok()?
			.parse::<f64>()
			.ok()
			.map(Js::Number)
	}

	fn hex4(&mut self) -> Option<u32> {
		let digits = self.bytes.get(self.at..self.at + 4)?;
		let text = std::str::from_utf8(digits).ok()?;

		if !text.bytes().all(|byte| byte.is_ascii_hexdigit()) {
			return None;
		}

		self.at += 4;
		u32::from_str_radix(text, 16).ok()
	}

	fn string(&mut self) -> Option<String> {
		self.at += 1;
		let mut out = String::new();

		loop {
			let start = self.at;

			while let Some(byte) = self.peek() {
				if byte == b'"' || byte == b'\\' || byte < 0x20 {
					break;
				}

				self.at += 1;
			}

			out.push_str(std::str::from_utf8(&self.bytes[start..self.at]).ok()?);

			match self.peek()? {
				b'"' => {
					self.at += 1;
					return Some(out);
				}
				b'\\' => {
					self.at += 1;
					let escape = self.peek()?;
					self.at += 1;

					match escape {
						b'"' => out.push('"'),
						b'\\' => out.push('\\'),
						b'/' => out.push('/'),
						b'b' => out.push('\u{8}'),
						b'f' => out.push('\u{C}'),
						b'n' => out.push('\n'),
						b'r' => out.push('\r'),
						b't' => out.push('\t'),
						b'u' => {
							let unit = self.hex4()?;
							out.push(self.unicode(unit));
						}
						_ => return None,
					}
				}
				// A raw control character
				_ => return None,
			}
		}
	}

	/// The character `\uXXXX` starts: a surrogate pair takes the next escape too; a lone surrogate
	/// is U+FFFD.
	fn unicode(&mut self, unit: u32) -> char {
		if (0xD800..0xDC00).contains(&unit) && self.bytes[self.at..].starts_with(b"\\u") {
			let saved = self.at;
			self.at += 2;

			if let Some(low) = self.hex4().filter(|low| (0xDC00..0xE000).contains(low)) {
				let code = 0x10000 + ((unit - 0xD800) << 10) + (low - 0xDC00);
				return char::from_u32(code).unwrap_or('\u{FFFD}');
			}

			self.at = saved;
		}

		char::from_u32(unit).unwrap_or('\u{FFFD}')
	}

	fn nested(&mut self, read: fn(&mut Self) -> Option<Js>) -> Option<Js> {
		self.depth += 1;
		let value = read(self);
		self.depth -= 1;

		value
	}

	/// A whole container checked as `JSON.parse` would, without recursion; `None` where it throws.
	/// It stands as an empty container of its kind ([`MAX_DEPTH`]).
	fn skip(&mut self) -> Option<Js> {
		let outer = self.peek()?;
		// The closers of the containers open, innermost last
		let mut open: Vec<u8> = Vec::new();
		// Whether the next token is a value (else a `,` or a closer)
		let mut want_value = true;

		loop {
			self.skip_space();

			if want_value {
				match self.peek()? {
					b'[' => {
						self.at += 1;
						open.push(b']');
						self.skip_space();

						if self.peek() == Some(b']') {
							self.at += 1;
							open.pop();
							want_value = false;
						}
					}
					b'{' => {
						self.at += 1;
						open.push(b'}');
						self.skip_space();

						if self.peek() == Some(b'}') {
							self.at += 1;
							open.pop();
							want_value = false;
						} else {
							self.key()?;
						}
					}
					b'"' => {
						self.string()?;
						want_value = false;
					}
					b'n' => {
						self.literal(b"null", Js::Null)?;
						want_value = false;
					}
					b't' => {
						self.literal(b"true", Js::Null)?;
						want_value = false;
					}
					b'f' => {
						self.literal(b"false", Js::Null)?;
						want_value = false;
					}
					b'-' | b'0'..=b'9' => {
						self.number()?;
						want_value = false;
					}
					_ => return None,
				}
			} else {
				let closer = *open.last()?;

				match self.peek()? {
					b',' => {
						self.at += 1;

						if closer == b'}' {
							self.skip_space();
							self.key()?;
						}

						want_value = true;
					}
					byte if byte == closer => {
						self.at += 1;
						open.pop();
					}
					_ => return None,
				}
			}

			if open.is_empty() && !want_value {
				break;
			}
		}

		Some(if outer == b'[' {
			Js::Array(Vec::new())
		} else {
			Js::Object(Vec::new())
		})
	}

	/// An object key and its `:`, for [`skip`](Self::skip).
	fn key(&mut self) -> Option<()> {
		if self.peek() != Some(b'"') {
			return None;
		}

		self.string()?;
		self.skip_space();

		if self.peek() != Some(b':') {
			return None;
		}

		self.at += 1;
		Some(())
	}

	fn array(&mut self) -> Option<Js> {
		self.at += 1;
		let mut items = Vec::new();
		self.skip_space();

		if self.peek() == Some(b']') {
			self.at += 1;
			return Some(Js::Array(items));
		}

		loop {
			items.push(self.value()?);
			self.skip_space();

			match self.peek()? {
				b',' => self.at += 1,
				b']' => {
					self.at += 1;
					return Some(Js::Array(items));
				}
				_ => return None,
			}
		}
	}

	fn object(&mut self) -> Option<Js> {
		self.at += 1;
		let mut entries: Vec<(String, Js)> = Vec::new();
		self.skip_space();

		if self.peek() == Some(b'}') {
			self.at += 1;
			return Some(Js::Object(entries));
		}

		loop {
			self.skip_space();

			if self.peek() != Some(b'"') {
				return None;
			}

			let key = self.string()?;
			self.skip_space();

			if self.peek() != Some(b':') {
				return None;
			}

			self.at += 1;
			let value = self.value()?;

			match entries.iter_mut().find(|(name, _)| *name == key) {
				Some(entry) => entry.1 = value,
				None => entries.push((key, value)),
			}

			self.skip_space();

			match self.peek()? {
				b',' => self.at += 1,
				b'}' => {
					self.at += 1;
					return Some(Js::Object(entries));
				}
				_ => return None,
			}
		}
	}
}

/// `parseJson`'s first half: the body (already capped) as `new TextDecoder().decode` and
/// `JSON.parse` read it; 400 `INVALID_JSON` when it doesn't parse.
pub fn decode(bytes: &[u8]) -> Result<Js, HttpError> {
	let text = String::from_utf8_lossy(bytes);
	let text = text.strip_prefix('\u{FEFF}').unwrap_or(&text);

	parse(text)
		.ok_or_else(|| HttpError::new(StatusCode::BAD_REQUEST, "INVALID_JSON", "Invalid JSON body"))
}

fn invalid(message: impl Into<std::borrow::Cow<'static, str>>) -> HttpError {
	HttpError::new(StatusCode::BAD_REQUEST, "INVALID_BODY", message)
}

/// The root must be an object (an array is one, with none of the keys).
pub(crate) fn object(body: &Js) -> Result<(), HttpError> {
	match body {
		Js::Array(_) | Js::Object(_) => Ok(()),
		other => Err(invalid(format!(
			"Invalid input: expected object, received {}",
			other.received()
		))),
	}
}

/// An optional `'string'` key.
pub(crate) fn optional_string(body: &Js, key: &str) -> Result<Option<String>, HttpError> {
	match body.get(key) {
		None => Ok(None),
		Some(Js::String(text)) => Ok(Some(text.clone())),
		Some(other) => Err(invalid(format!(
			"Invalid input: expected string, received {}",
			other.received()
		))),
	}
}

/// `PLAYLIST_PRIVACY`.
pub const PRIVACY: [&str; 3] = ["public", "unlisted", "private"];

/// An optional `enumType(PLAYLIST_PRIVACY)` key.
fn optional_privacy(body: &Js) -> Result<Option<&'static str>, HttpError> {
	match body.get("privacy") {
		None => Ok(None),
		Some(Js::String(text)) if PRIVACY.contains(&text.as_str()) => {
			Ok(PRIVACY.iter().copied().find(|value| value == text))
		}
		Some(_) => Err(invalid(
			r#"Invalid option: expected one of "public"|"unlisted"|"private""#,
		)),
	}
}

/// The body of `POST /api/playlists` and `PATCH /api/playlists/<id>` (`source` only on `POST`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PlaylistBody {
	pub title: Option<String>,
	pub description: Option<String>,
	pub privacy: Option<&'static str>,
	pub source: Option<String>,
}

/// `createSchema` (`with_source`) or `updateSchema`. arktype reports the first invalid key in the
/// schema's declaration order (title, description, privacy, source), not the body's order or the
/// sorted order its `json` shows; checked against arktype 3.0.5.
pub fn playlist_body(body: &Js, with_source: bool) -> Result<PlaylistBody, HttpError> {
	object(body)?;

	let title = optional_string(body, "title")?;
	let description = optional_string(body, "description")?;
	let privacy = optional_privacy(body)?;
	let source = if with_source {
		optional_string(body, "source")?
	} else {
		None
	};

	Ok(PlaylistBody {
		title,
		description,
		privacy,
		source,
	})
}

/// `moveSchema`: `{ after: <video id> | null }`.
pub fn move_body(body: &Js) -> Result<Option<String>, HttpError> {
	object(body)?;

	match body.get("after") {
		None => Err(invalid("after must be a string or null (was missing)")),
		Some(Js::Null) => Ok(None),
		Some(Js::String(id)) if crate::api::params::is_video_id(id) => Ok(Some(id.clone())),
		Some(Js::String(_)) => Err(invalid("a video id or null")),
		Some(_) => Err(invalid("after must be a string or null")),
	}
}

/// The body of `PATCH /api/watch/<id>` (`ViewerStatePatch`).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct ViewerPatch {
	/// `-1`, `0` or `1` (`-0` reads as `0`, as `===` sees it).
	pub rating: Option<i64>,
	pub played: bool,
	/// Seconds, finite and not negative.
	pub progress: Option<f64>,
	pub watched: bool,
}

impl ViewerPatch {
	/// `HISTORY_FIELDS`: the fields that spend the `progress` bucket.
	#[must_use]
	pub fn writes_history(&self) -> bool {
		self.played || self.progress.is_some() || self.watched
	}

	/// The fields that make `updateViewerState` fetch the video first.
	#[must_use]
	pub fn fetches_video(&self) -> bool {
		self.rating.is_some() || self.played || self.watched
	}
}

fn optional_true(body: &Js, key: &str) -> Result<bool, HttpError> {
	match body.get(key) {
		None => Ok(false),
		Some(Js::Bool(true)) => Ok(true),
		Some(_) => Err(invalid(format!("{key} must be true"))),
	}
}

/// `patchSchema`, its keys checked in declaration order (rating, played, progress, watched), as
/// arktype does.
pub fn viewer_patch(body: &Js) -> Result<ViewerPatch, HttpError> {
	object(body)?;

	let rating = match body.get("rating") {
		None => None,
		// `z.literal`: `===`, so `-0` is `0`
		Some(Js::Number(value)) if (-1.0..=1.0).contains(value) && value.fract() == 0.0 =>
		{
			#[expect(clippy::cast_possible_truncation, reason = "-1, 0 or 1")]
			Some(*value as i64)
		}
		Some(_) => return Err(invalid("rating must be 0, 1 or -1")),
	};
	let played = optional_true(body, "played")?;
	let progress = match body.get("progress") {
		None => None,
		Some(Js::Number(value)) if !value.is_finite() || value.is_nan() => {
			return Err(invalid(format!(
				"Invalid input: expected number, received {}",
				Js::Number(*value).received()
			)));
		}
		Some(Js::Number(value)) if *value < 0.0 => {
			return Err(invalid("Too small: expected number to be >=0"));
		}
		// `-0` passes `>= 0`; SQLite stores it as 0 either way
		Some(Js::Number(value)) => Some(*value + 0.0),
		Some(other) => {
			return Err(invalid(format!(
				"Invalid input: expected number, received {}",
				other.received()
			)));
		}
	};
	let watched = optional_true(body, "watched")?;

	Ok(ViewerPatch {
		rating,
		played,
		progress,
		watched,
	})
}

#[cfg(test)]
mod tests {
	use super::*;

	fn message(result: Result<impl std::fmt::Debug, HttpError>) -> String {
		match result {
			Ok(value) => format!("OK {value:?}"),
			Err(error) => error.message.into_owned(),
		}
	}

	fn js(text: &str) -> Js {
		parse(text).unwrap_or_else(|| panic!("{text}"))
	}

	/// `depth` arrays around `inner`.
	fn nest(depth: usize, inner: &str) -> String {
		format!("{}{inner}{}", "[".repeat(depth), "]".repeat(depth))
	}

	#[test]
	fn deep_nesting_neither_overflows_nor_changes_the_answer() {
		// 8,000 levels fit the Invidious PATCH's 16 KiB; built recursively they overflowed the stack
		let deep = format!(
			r#"{{"title":{}}}"#,
			nest(8000, r#"{"a":[1,"x",null,true,false,-2.5e3,{}]}"#)
		);
		let body = js(&deep);
		assert_eq!(body.get("title").map(Js::received), Some("object"));
		assert!(parse(&nest(8000, "")).is_some());

		// Syntax past the depth is still JSON.parse's
		for bad in [
			"[1,]",
			"[,1]",
			r#"{"a"}"#,
			r#"{"a":1,}"#,
			"[1 2]",
			r"{1:2}",
			"[tru]",
			"[\"x]",
			"[01]",
			"[}",
			"{]",
			"[[]",
		] {
			assert_eq!(parse(&nest(40, bad)), None, "{bad}");
		}

		// Past the depth a container stands as an empty one of its kind
		assert_eq!(js(&nest(40, "1")), js(&nest(MAX_DEPTH + 1, "")));
	}

	#[test]
	fn the_skipped_part_accepts_what_serde_json_accepts() {
		// serde_json stops at 128 levels; between 33 and 100 both read the same grammar
		let inners = [
			"1",
			"[]",
			"{}",
			r#"{"a":[1,{"b":null}],"c":"d"}"#,
			r#"[1,"\u00e9",{"k":[true,false]}]"#,
			"[1,]",
			r#"{"a":1,}"#,
			"[1 2]",
			r#"{"a" 1}"#,
			"[-]",
			"[1.]",
			"[1e]",
			r#"["\x"]"#,
			"[nul]",
		];

		for depth in [33, 50, 99] {
			for inner in inners {
				let text = nest(depth, inner);
				assert_eq!(
					parse(&text).is_some(),
					serde_json::from_str::<serde_json::Value>(&text).is_ok(),
					"{text}"
				);
			}
		}
	}

	#[test]
	fn parses_like_json_parse() {
		assert_eq!(js(" 1e400 "), Js::Number(f64::INFINITY));
		assert_eq!(js("-1e400"), Js::Number(f64::NEG_INFINITY));
		assert_eq!(
			js("[1,2]"),
			Js::Array(vec![Js::Number(1.0), Js::Number(2.0)])
		);
		assert_eq!(
			js(r#"{"a":1,"b":2,"a":3}"#),
			Js::Object(vec![
				("a".to_owned(), Js::Number(3.0)),
				("b".to_owned(), Js::Number(2.0))
			])
		);
		assert_eq!(
			js(r#""\ud83d\ude00\ud800x\u00e9\n""#),
			Js::String("😀\u{FFFD}xé\n".to_owned())
		);

		for bad in [
			"",
			"01",
			"1.",
			".5",
			"+1",
			"[1,]",
			"{\"a\":1,}",
			"'a'",
			"\"\t\"",
			"nul",
			"1 2",
			"{a:1}",
			"\"\\x\"",
			"\u{feff}1",
		] {
			assert_eq!(parse(bad), None, "{bad:?}");
		}

		assert_eq!(
			decode("\u{feff}{}".as_bytes()).map_err(|e| e.code),
			Ok(Js::Object(Vec::new()))
		);
		assert_eq!(
			decode(b"{").map_err(|e| e.code.into_owned()),
			Err("INVALID_JSON".to_owned())
		);
	}

	/// The messages arktype gives for the app's schemas (`firstValidationMessage`).
	#[test]
	fn schema_messages_match_arktype() {
		let create = |text: &str| message(playlist_body(&js(text), true));
		assert_eq!(
			create("null"),
			"Invalid input: expected object, received null"
		);
		assert_eq!(
			create("\"x\""),
			"Invalid input: expected object, received string"
		);
		assert_eq!(
			create("true"),
			"Invalid input: expected object, received boolean"
		);
		assert!(create("[1]").starts_with("OK"));
		assert_eq!(
			create(r#"{"title":1e999}"#),
			"Invalid input: expected string, received Infinity"
		);
		assert_eq!(
			create(r#"{"title":[]}"#),
			"Invalid input: expected string, received object"
		);
		// The first invalid key in declaration order: title, description, privacy, source (the
		// answers of the app's schemas through arktype 3.0.5, for these exact bodies)
		assert_eq!(
			create(r#"{"privacy":"x","title":true}"#),
			"Invalid input: expected string, received boolean"
		);
		assert_eq!(
			create(r#"{"source":1,"title":true}"#),
			"Invalid input: expected string, received boolean"
		);
		assert_eq!(
			create(r#"{"description":1,"title":true}"#),
			"Invalid input: expected string, received boolean"
		);
		assert_eq!(
			create(r#"{"source":1,"privacy":"x"}"#),
			r#"Invalid option: expected one of "public"|"unlisted"|"private""#
		);
		assert_eq!(
			create(r#"{"privacy":"x","description":true}"#),
			"Invalid input: expected string, received boolean"
		);
		assert_eq!(
			create(r#"{"source":1,"privacy":2,"description":3,"title":false}"#),
			"Invalid input: expected string, received boolean"
		);
		let update = |text: &str| message(playlist_body(&js(text), false));
		assert_eq!(
			update(r#"{"privacy":"x","title":true}"#),
			"Invalid input: expected string, received boolean"
		);
		assert!(update(r#"{"source":1}"#).starts_with("OK"));

		let moved = |text: &str| message(move_body(&js(text)));
		assert_eq!(moved("{}"), "after must be a string or null (was missing)");
		assert_eq!(moved("[]"), "after must be a string or null (was missing)");
		assert_eq!(moved(r#"{"after":1}"#), "after must be a string or null");
		assert_eq!(moved(r#"{"after":"dQw4w9WgXcB"}"#), "a video id or null");
		assert_eq!(moved(r#"{"after":null}"#), "OK None");

		let patch = |text: &str| message(viewer_patch(&js(text)));
		assert_eq!(
			patch(r#"{"played":false,"rating":2}"#),
			"rating must be 0, 1 or -1"
		);
		assert_eq!(patch(r#"{"rating":"1"}"#), "rating must be 0, 1 or -1");
		assert_eq!(
			patch(r#"{"progress":-1,"played":false}"#),
			"played must be true"
		);
		assert_eq!(
			patch(r#"{"watched":0,"progress":"x","played":1}"#),
			"played must be true"
		);
		assert_eq!(
			patch(r#"{"watched":0,"rating":5}"#),
			"rating must be 0, 1 or -1"
		);
		assert_eq!(
			patch(r#"{"watched":false,"progress":-1}"#),
			"Too small: expected number to be >=0"
		);
		assert_eq!(
			patch(r#"{"progress":1e400}"#),
			"Invalid input: expected number, received Infinity"
		);
		assert_eq!(
			patch(r#"{"progress":"1"}"#),
			"Invalid input: expected number, received string"
		);
		assert_eq!(
			patch(r#"{"progress":-0,"rating":-0}"#),
			"OK ViewerPatch { rating: Some(0), played: false, progress: Some(0.0), watched: false }"
		);
	}
}
