//! The click beacon's body, as `parseJson(request, type({ videoId: 'string' }), { maxBytes: 256 })`
//! reads it: `JSON.parse` of the decoded text, then arktype's check and its first message.
//!
//! `serde_json` refuses JSON that `JSON.parse` takes: numbers past `f64` (`1e400` is `Infinity`),
//! lone surrogate escapes (`"\ud800"`) and nesting past 128 levels (256 bytes hold 127 more). A body
//! that carries one of those in a key the schema drops would get 400 `INVALID_JSON` where Bun
//! answers 204, so this reads the grammar itself (ECMA-404, which `JSON.parse` implements) and
//! keeps only what the schema looks at: the root's type and the last `videoId` of a root object.

use http::StatusCode;

use crate::api::HttpError;

/// What the schema keeps of a valid body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClickBody {
	/// `videoId`, or `None` when the string holds a lone surrogate (no `String` can, and no video id
	/// does either).
	pub video_id: Option<String>,
}

/// A JSON value's type as arktype names it (`typeof`, with `null` apart, arrays as objects, and
/// a number past `f64` as the infinity `JSON.parse` makes of it).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
	Null,
	Boolean,
	Number,
	Infinity,
	NegativeInfinity,
	String,
	Object,
}

impl Kind {
	fn name(self) -> &'static str {
		match self {
			Self::Null => "null",
			Self::Boolean => "boolean",
			Self::Number => "number",
			Self::Infinity => "Infinity",
			Self::NegativeInfinity => "-Infinity",
			Self::String => "string",
			Self::Object => "object",
		}
	}
}

/// A value the parser read: its kind, and its text when it is a string without lone surrogates.
struct Value {
	kind: Kind,
	text: Option<String>,
	/// The root object's last `videoId`, when this is the root object.
	video_id: Option<Box<Value>>,
}

impl Value {
	fn of(kind: Kind) -> Self {
		Self {
			kind,
			text: None,
			video_id: None,
		}
	}
}

/// `parseJson` for `{ videoId: string }`: 400 `INVALID_JSON` when `JSON.parse` throws, 400
/// `INVALID_BODY` with arktype's message when the shape is wrong.
pub fn parse_click(bytes: &[u8]) -> Result<ClickBody, HttpError> {
	// `new TextDecoder().decode`: invalid UTF-8 becomes U+FFFD, one leading BOM is dropped
	let text = String::from_utf8_lossy(bytes);
	let text = text.strip_prefix('\u{FEFF}').unwrap_or(&text);

	let root = parse(text).ok_or_else(|| {
		HttpError::new(StatusCode::BAD_REQUEST, "INVALID_JSON", "Invalid JSON body")
	})?;

	let invalid =
		|message: String| HttpError::new(StatusCode::BAD_REQUEST, "INVALID_BODY", message);

	if root.kind != Kind::Object {
		return Err(invalid(format!(
			"Invalid input: expected object, received {}",
			root.kind.name()
		)));
	}

	match root.video_id {
		None => Err(invalid(String::from(
			"videoId must be a string (was missing)",
		))),
		Some(value) if value.kind == Kind::String => Ok(ClickBody {
			video_id: value.text,
		}),
		Some(value) => Err(invalid(format!(
			"Invalid input: expected string, received {}",
			value.kind.name()
		))),
	}
}

/// `JSON.parse(text)`, or `None` where it throws.
fn parse(text: &str) -> Option<Value> {
	let mut parser = Parser {
		text,
		bytes: text.as_bytes(),
		at: 0,
	};

	parser.skip_space();
	let value = parser.value(true)?;
	parser.skip_space();

	(parser.at == parser.bytes.len()).then_some(value)
}

struct Parser<'a> {
	text: &'a str,
	bytes: &'a [u8],
	at: usize,
}

impl Parser<'_> {
	fn peek(&self) -> Option<u8> {
		self.bytes.get(self.at).copied()
	}

	fn eat(&mut self, byte: u8) -> bool {
		if self.peek() == Some(byte) {
			self.at += 1;
			true
		} else {
			false
		}
	}

	fn skip_space(&mut self) {
		while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
			self.at += 1;
		}
	}

	fn literal(&mut self, word: &[u8], kind: Kind) -> Option<Value> {
		self.bytes[self.at..].starts_with(word).then(|| {
			self.at += word.len();
			Value::of(kind)
		})
	}

	/// One value; `root` keeps the `videoId` of an object.
	fn value(&mut self, root: bool) -> Option<Value> {
		match self.peek()? {
			b'{' => self.object(root),
			b'[' => self.array(),
			b'"' => {
				let text = self.string()?;
				Some(Value {
					kind: Kind::String,
					text,
					video_id: None,
				})
			}
			b't' => self.literal(b"true", Kind::Boolean),
			b'f' => self.literal(b"false", Kind::Boolean),
			b'n' => self.literal(b"null", Kind::Null),
			_ => self.number(),
		}
	}

	fn object(&mut self, root: bool) -> Option<Value> {
		self.at += 1;
		let mut value = Value::of(Kind::Object);
		self.skip_space();

		if self.eat(b'}') {
			return Some(value);
		}

		loop {
			self.skip_space();

			if self.peek() != Some(b'"') {
				return None;
			}

			let key = self.string()?;
			self.skip_space();

			if !self.eat(b':') {
				return None;
			}

			self.skip_space();
			let member = self.value(false)?;

			// `JSON.parse` keeps the last of repeated keys
			if root && key.as_deref() == Some("videoId") {
				value.video_id = Some(Box::new(member));
			}

			self.skip_space();

			if self.eat(b'}') {
				return Some(value);
			}

			if !self.eat(b',') {
				return None;
			}
		}
	}

	fn array(&mut self) -> Option<Value> {
		self.at += 1;
		self.skip_space();

		if self.eat(b']') {
			return Some(Value::of(Kind::Object));
		}

		loop {
			self.skip_space();
			self.value(false)?;
			self.skip_space();

			if self.eat(b']') {
				return Some(Value::of(Kind::Object));
			}

			if !self.eat(b',') {
				return None;
			}
		}
	}

	fn digits(&mut self) -> usize {
		let start = self.at;

		while matches!(self.peek(), Some(b'0'..=b'9')) {
			self.at += 1;
		}

		self.at - start
	}

	/// `-? (0 | [1-9][0-9]*) (. [0-9]+)? ([eE] [+-]? [0-9]+)?`, any magnitude.
	fn number(&mut self) -> Option<Value> {
		let start = self.at;
		self.eat(b'-');

		match self.peek()? {
			b'0' => self.at += 1,
			b'1'..=b'9' => {
				self.digits();
			}
			_ => return None,
		}

		if self.eat(b'.') && self.digits() == 0 {
			return None;
		}

		if matches!(self.peek(), Some(b'e' | b'E')) {
			self.at += 1;

			if !self.eat(b'+') {
				self.eat(b'-');
			}

			if self.digits() == 0 {
				return None;
			}
		}

		// Correctly rounded, as `JSON.parse` reads it: past `f64::MAX` (rounding) is an infinity
		let value: f64 = self.text.get(start..self.at)?.parse().ok()?;

		Some(Value::of(if value == f64::INFINITY {
			Kind::Infinity
		} else if value == f64::NEG_INFINITY {
			Kind::NegativeInfinity
		} else {
			Kind::Number
		}))
	}

	fn hex4(&mut self) -> Option<u16> {
		let digits = self.bytes.get(self.at..self.at + 4)?;
		let text = std::str::from_utf8(digits).ok()?;

		if !text.bytes().all(|byte| byte.is_ascii_hexdigit()) {
			return None;
		}

		self.at += 4;
		u16::from_str_radix(text, 16).ok()
	}

	/// A string literal: `Some(text)`, `Some(None)` when it holds a lone surrogate, `None` when it
	/// is malformed (an unescaped control character, a bad escape, no closing quote).
	#[expect(
		clippy::option_option,
		reason = "malformed (None) and valid-but-unrepresentable (Some(None)) are different answers"
	)]
	fn string(&mut self) -> Option<Option<String>> {
		self.at += 1;
		let mut units: Vec<u16> = Vec::new();

		loop {
			let character = self.text.get(self.at..)?.chars().next()?;
			self.at += character.len_utf8();

			match character {
				'"' => return Some(String::from_utf16(&units).ok()),
				'\\' => {
					let escape = self.peek()?;
					self.at += 1;

					match escape {
						b'"' => units.push(u16::from(b'"')),
						b'\\' => units.push(u16::from(b'\\')),
						b'/' => units.push(u16::from(b'/')),
						b'b' => units.push(0x08),
						b'f' => units.push(0x0c),
						b'n' => units.push(u16::from(b'\n')),
						b'r' => units.push(u16::from(b'\r')),
						b't' => units.push(u16::from(b'\t')),
						b'u' => units.push(self.hex4()?),
						_ => return None,
					}
				}
				'\u{0}'..='\u{1f}' => return None,
				other => {
					let mut buffer = [0_u16; 2];
					units.extend_from_slice(other.encode_utf16(&mut buffer));
				}
			}
		}
	}
}
