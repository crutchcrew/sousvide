//! `JSON.parse` as JavaScript reads it, into values shaped like the objects the TS parsers look at.
//!
//! `serde_json` is close but not the same: it refuses a lone surrogate escape (`"\ud800"`, which
//! JavaScript keeps and Bun writes to SQLite as U+FFFD), a number past `f64` (`1e400`, `Infinity` in
//! JavaScript) and nesting past 128 levels. This parser takes all three as JavaScript does, with an
//! explicit stack, so no input can overflow the thread's stack.

/// A parsed JSON value.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
	Null,
	Bool(bool),
	Number(f64),
	String(String),
	Array(Vec<Value>),
	Object(Object),
}

impl Drop for Value {
	/// Drops nested values one at a time: a deep array (`[[[…]]]`, which `JSON.parse` takes) would
	/// otherwise overflow the stack in the recursive drop.
	fn drop(&mut self) {
		fn take(value: &mut Value, stack: &mut Vec<Value>) {
			match value {
				Value::Array(items) => stack.append(items),
				Value::Object(object) => {
					stack.extend(object.members.drain(..).map(|(_, value)| value));
				}
				_ => {}
			}
		}

		let mut stack = Vec::new();
		take(self, &mut stack);
		while let Some(mut value) = stack.pop() {
			take(&mut value, &mut stack);
		}
	}
}

/// An object's members in the order JavaScript enumerates them... for the string keys the import
/// reads (none of them integer-like). A repeated key keeps its first place and its last value, as
/// `JSON.parse` assigns it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Object {
	members: Vec<(String, Value)>,
}

impl Object {
	/// `object[key]` as an own property: `None` when the object has no such member.
	#[must_use]
	pub fn get(&self, key: &str) -> Option<&Value> {
		self.members
			.iter()
			.find(|(name, _)| name == key)
			.map(|(_, value)| value)
	}

	/// `Object.hasOwn(object, key)`.
	#[must_use]
	pub fn has(&self, key: &str) -> bool {
		self.members.iter().any(|(name, _)| name == key)
	}

	fn insert(&mut self, key: String, value: Value) {
		if let Some(slot) = self.members.iter_mut().find(|(name, _)| *name == key) {
			slot.1 = value;
		} else {
			self.members.push((key, value));
		}
	}
}

/// `JSON.parse(text)`, `None` where it throws.
#[must_use]
pub fn parse(text: &str) -> Option<Value> {
	Parser {
		bytes: text.as_bytes(),
		text,
		at: 0,
	}
	.document()
}

enum Frame {
	Array(Vec<Value>),
	Object(Object, String),
}

struct Parser<'a> {
	bytes: &'a [u8],
	text: &'a str,
	at: usize,
}

impl Parser<'_> {
	fn skip_whitespace(&mut self) {
		while let Some(b' ' | b'\t' | b'\n' | b'\r') = self.bytes.get(self.at) {
			self.at += 1;
		}
	}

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

	fn literal(&mut self, word: &str) -> bool {
		if self.bytes[self.at..].starts_with(word.as_bytes()) {
			self.at += word.len();
			true
		} else {
			false
		}
	}

	fn document(mut self) -> Option<Value> {
		let value = self.value()?;
		self.skip_whitespace();
		(self.at == self.bytes.len()).then_some(value)
	}

	/// One value, nested ones included, without recursion.
	fn value(&mut self) -> Option<Value> {
		let mut stack: Vec<Frame> = Vec::new();

		loop {
			self.skip_whitespace();

			// A value starts here: a scalar, or a container whose members follow.
			let mut done = match self.peek()? {
				b'[' => {
					self.at += 1;
					self.skip_whitespace();
					if self.eat(b']') {
						Value::Array(Vec::new())
					} else {
						stack.push(Frame::Array(Vec::new()));
						continue;
					}
				}
				b'{' => {
					self.at += 1;
					self.skip_whitespace();
					if self.eat(b'}') {
						Value::Object(Object::default())
					} else {
						let key = self.key()?;
						stack.push(Frame::Object(Object::default(), key));
						continue;
					}
				}
				b'"' => Value::String(self.string()?),
				b't' if self.literal("true") => Value::Bool(true),
				b'f' if self.literal("false") => Value::Bool(false),
				b'n' if self.literal("null") => Value::Null,
				b'-' | b'0'..=b'9' => Value::Number(self.number()?),
				_ => return None,
			};

			// Hand the value to the containers it closes.
			loop {
				let Some(frame) = stack.last_mut() else {
					return Some(done);
				};
				self.skip_whitespace();

				match frame {
					Frame::Array(items) => {
						items.push(done);
						if self.eat(b',') {
							break;
						}
						if !self.eat(b']') {
							return None;
						}
					}
					Frame::Object(object, key) => {
						object.insert(std::mem::take(key), done);
						if self.eat(b',') {
							self.skip_whitespace();
							*key = self.key()?;
							break;
						}
						if !self.eat(b'}') {
							return None;
						}
					}
				}

				done = match stack.pop() {
					Some(Frame::Array(items)) => Value::Array(items),
					Some(Frame::Object(object, _)) => Value::Object(object),
					None => return None,
				};
			}
		}
	}

	/// `"key"` and the `:` after it.
	fn key(&mut self) -> Option<String> {
		if self.peek() != Some(b'"') {
			return None;
		}
		let key = self.string()?;
		self.skip_whitespace();
		self.eat(b':').then_some(key)
	}

	fn string(&mut self) -> Option<String> {
		self.at += 1;
		let mut out = String::new();
		let mut start = self.at;
		// A high surrogate escape waiting for its low half.
		let mut high: Option<u16> = None;

		loop {
			let byte = self.peek()?;

			match byte {
				b'"' | b'\\' => {
					if start < self.at {
						flush_high(&mut out, &mut high);
						out.push_str(&self.text[start..self.at]);
					}
					self.at += 1;

					if byte == b'"' {
						flush_high(&mut out, &mut high);
						return Some(out);
					}

					let escape = self.peek()?;
					self.at += 1;
					let simple = match escape {
						b'"' => Some('"'),
						b'\\' => Some('\\'),
						b'/' => Some('/'),
						b'b' => Some('\u{8}'),
						b'f' => Some('\u{c}'),
						b'n' => Some('\n'),
						b'r' => Some('\r'),
						b't' => Some('\t'),
						b'u' => None,
						_ => return None,
					};

					if let Some(c) = simple {
						flush_high(&mut out, &mut high);
						out.push(c);
					} else {
						let hex = self.text.get(self.at..self.at + 4)?;
						if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
							return None;
						}
						let unit = u16::from_str_radix(hex, 16).ok()?;
						self.at += 4;
						push_unit(&mut out, &mut high, unit);
					}

					start = self.at;
				}
				0..=0x1f => return None,
				_ => self.at += 1,
			}
		}
	}

	fn number(&mut self) -> Option<f64> {
		let start = self.at;
		self.eat(b'-');

		match self.peek()? {
			b'0' => self.at += 1,
			b'1'..=b'9' => self.digits(),
			_ => return None,
		}

		if self.eat(b'.') {
			if !self.peek()?.is_ascii_digit() {
				return None;
			}
			self.digits();
		}

		if matches!(self.peek(), Some(b'e' | b'E')) {
			self.at += 1;
			if matches!(self.peek(), Some(b'+' | b'-')) {
				self.at += 1;
			}
			if !self.peek()?.is_ascii_digit() {
				return None;
			}
			self.digits();
		}

		self.text[start..self.at].parse().ok()
	}

	fn digits(&mut self) {
		while self.peek().is_some_and(|b| b.is_ascii_digit()) {
			self.at += 1;
		}
	}
}

fn flush_high(out: &mut String, high: &mut Option<u16>) {
	if high.take().is_some() {
		out.push('\u{fffd}');
	}
}

fn push_unit(out: &mut String, high: &mut Option<u16>, unit: u16) {
	match unit {
		0xd800..=0xdbff => {
			flush_high(out, high);
			*high = Some(unit);
		}
		0xdc00..=0xdfff => match high.take() {
			Some(first) => {
				let code =
					0x10000 + ((u32::from(first) - 0xd800) << 10) + (u32::from(unit) - 0xdc00);
				out.push(char::from_u32(code).unwrap_or('\u{fffd}'));
			}
			None => out.push('\u{fffd}'),
		},
		_ => {
			flush_high(out, high);
			out.push(char::from_u32(u32::from(unit)).unwrap_or('\u{fffd}'));
		}
	}
}

impl Value {
	/// `record(value)`: the object, or an empty one for anything else.
	#[must_use]
	pub fn record(value: Option<&Self>) -> &Object {
		static EMPTY: Object = Object {
			members: Vec::new(),
		};

		match value {
			Some(Self::Object(object)) => object,
			_ => &EMPTY,
		}
	}

	/// `rows(value)`: the array's items, or none.
	#[must_use]
	pub fn rows(value: Option<&Self>) -> &[Self] {
		match value {
			Some(Self::Array(items)) => items,
			_ => &[],
		}
	}

	#[must_use]
	pub fn is_array(value: Option<&Self>) -> bool {
		matches!(value, Some(Self::Array(_)))
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn reads_what_json_parse_reads() {
		assert_eq!(parse(" 1 "), Some(Value::Number(1.0)));
		assert_eq!(parse("1e400"), Some(Value::Number(f64::INFINITY)));
		assert_eq!(
			parse(r#""\ud800x\ud83d\ude00""#),
			Some(Value::String("\u{fffd}x😀".to_owned()))
		);
		assert_eq!(
			parse(r#""a\/b\n""#),
			Some(Value::String("a/b\n".to_owned()))
		);
		let parsed = parse(r#"{"a":1,"b":2,"a":3}"#);
		let Some(Value::Object(object)) = &parsed else {
			panic!("an object")
		};
		assert_eq!(object.get("a"), Some(&Value::Number(3.0)));
		assert_eq!(object.members[0].0, "a");
		let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
		assert!(parse(&deep).is_some());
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
			"[1 2]",
			"{a:1}",
			"\"\\x\"",
			"1 2",
			"NaN",
		] {
			assert_eq!(parse(bad), None, "{bad}");
		}
	}
}
