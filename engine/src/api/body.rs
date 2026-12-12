//! Request bodies as `parseJson` reads them: `new TextDecoder().decode`, then `JSON.parse`. The
//! route then checks the shape with its arktype schema and `firstValidationMessage`, as 400
//! `INVALID_BODY` (`areas/library/body.rs` has the library's).
//!
//! `serde_json` refuses what `JSON.parse` takes: a number past `f64` (`1e400` is `Infinity` to
//! JavaScript, and the schemas then say "received Infinity"), a lone surrogate escape and nesting
//! past 128 levels. This parser has `JSON.parse`'s rules. A lone surrogate becomes U+FFFD, the one
//! thing a Rust string can't hold (see [`JsonBody::lone_surrogates`]).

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
	#[must_use]
	pub fn received(&self) -> &'static str {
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

/// A body as `JSON.parse` read it.
#[derive(Debug, Clone, PartialEq)]
pub struct JsonBody {
	pub value: Js,
	/// A string or key held a lone surrogate escape, which [`Js`] holds as U+FFFD. bun:sqlite
	/// stores it as U+FFFD too, but `JSON.stringify` writes it back as the escape: a route that
	/// answers with a body string, or writes one into JSON text, hands such a body to Bun.
	pub lone_surrogates: bool,
}

/// `JSON.parse(text)`; `None` where it throws.
#[must_use]
pub fn parse(text: &str) -> Option<Js> {
	parse_body(text).map(|body| body.value)
}

/// [`parse`], and whether the text held a lone surrogate.
#[must_use]
pub fn parse_body(text: &str) -> Option<JsonBody> {
	let mut parser = Parser {
		bytes: text.as_bytes(),
		at: 0,
		depth: 0,
		lone: false,
	};
	let value = parser.value()?;
	parser.skip_space();

	(parser.at == parser.bytes.len()).then_some(JsonBody {
		value,
		lone_surrogates: parser.lone,
	})
}

struct Parser<'a> {
	bytes: &'a [u8],
	at: usize,
	/// Containers open around the value being read.
	depth: usize,
	/// A lone surrogate was read.
	lone: bool,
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

		char::from_u32(unit).unwrap_or_else(|| {
			self.lone = true;
			'\u{FFFD}'
		})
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
pub fn decode(bytes: &[u8]) -> Result<JsonBody, HttpError> {
	// Invalid UTF-8 becomes U+FFFD, one leading BOM is dropped
	let text = String::from_utf8_lossy(bytes);
	let text = text.strip_prefix('\u{FEFF}').unwrap_or(&text);

	parse_body(text)
		.ok_or_else(|| HttpError::new(StatusCode::BAD_REQUEST, "INVALID_JSON", "Invalid JSON body"))
}

#[cfg(test)]
mod tests {
	use super::*;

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
			Ok(JsonBody {
				value: Js::Object(Vec::new()),
				lone_surrogates: false
			})
		);
		assert_eq!(
			decode(b"{").map_err(|e| e.code.into_owned()),
			Err("INVALID_JSON".to_owned())
		);
	}

	#[test]
	fn reports_lone_surrogates() {
		let lone = |text: &str| parse_body(text).map(|body| body.lone_surrogates);
		assert_eq!(lone(r#""\ud800""#), Some(true));
		assert_eq!(lone(r#""\udfff""#), Some(true));
		assert_eq!(lone(r#"{"a\udc00":1}"#), Some(true));
		assert_eq!(lone(r#""\ud800\ud800\udc00""#), Some(true));
		assert_eq!(
			lone(&format!(r#"{{"a":{}}}"#, nest(40, r#""\ud800""#))),
			Some(true)
		);
		assert_eq!(lone(r#""\ud83d\ude00""#), Some(false));
		assert_eq!(lone(r#""\\ud800""#), Some(false));
		assert_eq!(lone(r#""\ufffd�""#), Some(false));
		assert_eq!(lone(r#""\ud800"#), None);
	}
}
