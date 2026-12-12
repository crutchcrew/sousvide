//! The OPML import's XML, read as `formats/opml.ts` reads it: `fast-xml-validator`'s
//! `SyntaxValidator` (1.4.4) decides whether the document is well-formed, then the elements are
//! taken as `fast-xml-parser` (5.x, `ignoreAttributes: false`, `processEntities: true`) builds its
//! object: attribute values trimmed, then the five XML entities decoded (numeric references stay as
//! written), a repeated child name turning into an array.
//!
//! `quick-xml` is not used: it accepts and refuses other documents than the validator (which takes a
//! second root element, `&name;` of any name in text, and a self-closing tag cut off at the end of
//! the file), and an upload must be refused exactly when Bun refuses it (the parser then throws on that cut-off tag).
//! Both scanners work on bytes:
//! every character they compare is ASCII, and names are checked as decoded text.

/// An element: its name, its attributes (decoded) and its child elements. Text is not kept; the
/// import reads none.
#[derive(Debug, Default)]
pub struct Element {
	pub name: String,
	pub attributes: Vec<(String, String)>,
	pub children: Vec<Element>,
}

impl Element {
	/// Whether `fast-xml-parser` makes the element an object: it has attributes or child elements.
	/// One holding only text (or nothing) becomes a string or number, which reads as `{}`.
	#[must_use]
	pub fn is_object(&self) -> bool {
		!self.attributes.is_empty() || !self.children.is_empty()
	}

	#[must_use]
	pub fn attribute(&self, name: &str) -> Option<&str> {
		self.attributes
			.iter()
			.find(|(key, _)| key == name)
			.map(|(_, value)| value.as_str())
	}

	/// The child elements named `name`.
	pub fn named<'a>(&'a self, name: &'a str) -> impl DoubleEndedIterator<Item = &'a Self> + 'a {
		self.children.iter().filter(move |child| child.name == name)
	}
}

/// The document's top-level elements, or `None` when the validator or the parser throws.
#[must_use]
pub fn parse(xml: &str) -> Option<Vec<Element>> {
	validate(xml)?;
	let lower = xml.to_ascii_lowercase();

	if lower.contains("<!doctype") || lower.contains("<!entity") {
		return None;
	}

	build(xml.as_bytes())
}

fn is_space(byte: Option<&u8>) -> bool {
	matches!(byte, Some(b' ' | b'\t' | b'\n' | b'\r'))
}

fn is_illegal_control(byte: u8) -> bool {
	byte <= 8 || byte == 11 || byte == 12 || (14..=31).contains(&byte)
}

fn is_word(byte: u8) -> bool {
	byte.is_ascii_alphanumeric() || byte == b'_'
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Version {
	V10,
	V11,
}

fn name_start(c: char, version: Version) -> bool {
	let c = c as u32;

	matches!(c, 0x41..=0x5a | 0x61..=0x7a | 0x5f)
		|| match version {
			Version::V10 => matches!(c, 0xc0..=0xd6 | 0xd8..=0xf6 | 0xf8..=0x2ff),
			Version::V11 => matches!(c, 0xc0..=0x2ff | 0x1_0000..=0xe_ffff),
		}
		|| matches!(
			c,
			0x370..=0x37d
				| 0x37f..=0x486
				| 0x488..=0x1fff
				| 0x200c..=0x200d
				| 0x2070..=0x218f
				| 0x2c00..=0x2fef
				| 0x3001..=0xd7ff
				| 0xf900..=0xfdcf
				| 0xfdf0..=0xfffd
		)
}

fn name_char(c: char, version: Version) -> bool {
	name_start(c, version)
		|| c.is_ascii_digit()
		|| matches!(c, '-' | '.' | '\u{b7}' | '\u{300}'..='\u{36f}' | '\u{203f}'..='\u{2040}')
		|| (version == Version::V11 && c == '\u{487}')
}

fn is_nc_name(name: &str, version: Version) -> bool {
	let mut chars = name.chars();

	chars.next().is_some_and(|c| name_start(c, version)) && chars.all(|c| name_char(c, version))
}

/// `xml-naming`'s `qName`.
fn is_qname(name: &str, version: Version) -> bool {
	match name.split_once(':') {
		Some((prefix, local)) => is_nc_name(prefix, version) && is_nc_name(local, version),
		None => is_nc_name(name, version),
	}
}

/// `xml-naming`'s `name`: a colon is a name character anywhere.
fn is_name(name: &str, version: Version) -> bool {
	let mut chars = name.chars();

	chars
		.next()
		.is_some_and(|c| c == ':' || name_start(c, version))
		&& chars.all(|c| c == ':' || name_char(c, version))
}

fn text(bytes: &[u8]) -> std::borrow::Cow<'_, str> {
	String::from_utf8_lossy(bytes)
}

/// `XmlDeclarationValidator.validate`: the version, and where the declaration ends.
fn declaration(xml: &[u8]) -> Option<(Version, usize)> {
	if !xml.starts_with(b"<?xml") {
		return Some((Version::V10, 0));
	}

	let end = find(xml, b"?>", 0)?;
	let body = &xml[5..end];
	let (attributes, leftover) = declaration_attributes(body);
	let mut version = Version::V10;
	let mut last: Option<usize> = None;

	for (name, value) in attributes {
		let index = ["version", "encoding", "standalone"]
			.iter()
			.position(|allowed| allowed.as_bytes() == name)?;

		if last.is_some_and(|last| index <= last) {
			return None;
		}
		last = Some(index);

		match index {
			0 => {
				version = match value {
					b"1.0" => Version::V10,
					b"1.1" => Version::V11,
					_ => return None,
				};
			}
			2 if value != b"yes" && value != b"no" => return None,
			_ => {}
		}
	}

	if !crate::js::trim(&text(&leftover)).is_empty() {
		return None;
	}

	Some((version, end + 2))
}

/// A `name="value"` pair of a declaration.
type Pair<'a> = (&'a [u8], &'a [u8]);

/// `scanDeclAttributes`: the `name="value"` pairs, and the rest.
fn declaration_attributes(body: &[u8]) -> (Vec<Pair<'_>>, Vec<u8>) {
	let mut matches = Vec::new();
	let mut leftover = Vec::new();
	let len = body.len();
	let mut i = 0;

	while i < len {
		if !is_space(body.get(i)) {
			leftover.push(body[i]);
			i += 1;
			continue;
		}

		let match_start = i;
		let mut p = i;
		while p < len && is_space(body.get(p)) {
			p += 1;
		}

		let name_start = p;
		while p < len && is_word(body[p]) {
			p += 1;
		}
		if p == name_start {
			leftover.extend_from_slice(&body[match_start..p.min(len)]);
			i = if p > match_start { p } else { match_start + 1 };
			continue;
		}
		let name = &body[name_start..p];

		let mut q = p;
		while q < len && is_space(body.get(q)) {
			q += 1;
		}
		if body.get(q) != Some(&b'=') {
			leftover.extend_from_slice(&body[match_start..p]);
			i = p;
			continue;
		}
		q += 1;
		while q < len && is_space(body.get(q)) {
			q += 1;
		}

		let quote = body.get(q).copied();
		let close = match quote {
			Some(quote @ (b'"' | b'\'')) => find(body, &[quote], q + 1),
			_ => None,
		};
		let Some(close) = close else {
			leftover.extend_from_slice(&body[match_start..p]);
			i = p;
			continue;
		};

		matches.push((name, &body[q + 1..close]));
		i = close + 1;
	}

	(matches, leftover)
}

fn find(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
	if from > haystack.len() {
		return None;
	}

	haystack[from..]
		.windows(needle.len())
		.position(|window| window == needle)
		.map(|at| at + from)
}

/// `_readPI`: from just after `<?`, the index of the `>` that closes it.
fn read_pi(xml: &[u8], start: usize, version: Version) -> Option<usize> {
	let mut validated = false;
	let mut i = start;

	while i < xml.len() {
		let c = xml[i];

		if !validated && (c == b' ' || c == b'?') {
			let name = text(&xml[start..i]);
			validated = true;

			if name.to_lowercase() == "xml" || !is_name(&name, version) {
				return None;
			}
		}

		if c == b'?' && xml.get(i + 1) == Some(&b'>') {
			return Some(i + 1);
		}

		i += 1;
	}

	None
}

/// `CommentCdataReader.read`, from the `!` of `<!`: the index of the closing `>`. A DOCTYPE is
/// refused: the import refuses any document naming one.
fn read_bang(xml: &[u8], i: usize) -> Option<usize> {
	let len = xml.len();
	let (body_start, close): (usize, &[u8]) = if len > i + 2 && xml[i + 1..].starts_with(b"--") {
		(i + 3, b"-->")
	} else if len > i + 8 && xml[i + 1..].starts_with(b"[CDATA[") {
		(i + 8, b"]]>")
	} else {
		return None;
	};

	let end = find(xml, close, body_start)?;

	if xml[body_start..end].iter().any(|&b| is_illegal_control(b)) {
		return None;
	}

	Some(end + 2)
}

/// `_validateAmpersand`: the index after a reference in text, or `None`.
fn validate_ampersand(xml: &[u8], at: usize) -> Option<usize> {
	let mut i = at + 1;

	match xml.get(i) {
		Some(b';') => return None,
		Some(b'#') => {
			i += 1;
			let hex = xml.get(i) == Some(&b'x');
			if hex {
				i += 1;
			}
			let digits_start = i;
			while i < xml.len() {
				if xml[i] == b';' {
					return (i > digits_start).then_some(i);
				}
				let digit = if hex {
					xml[i].is_ascii_hexdigit()
				} else {
					xml[i].is_ascii_digit()
				};
				if !digit {
					break;
				}
				i += 1;
			}
			return None;
		}
		_ => {}
	}

	let mut count = 0;

	while i < xml.len() {
		if is_word(xml[i]) && count < 20 {
			i += 1;
			count += 1;
			continue;
		}
		if xml[i] == b';' {
			break;
		}
		return None;
	}

	Some(i)
}

/// `_readAttributeStr`: the attribute text up to the `>` outside quotes, where it stopped, and
/// whether a `>` closed it. `None` for an open quote.
fn read_attribute_text(xml: &[u8], from: usize) -> Option<(&[u8], usize, bool)> {
	let mut quote: Option<u8> = None;
	let mut i = from;

	while i < xml.len() {
		let c = xml[i];

		if c == b'"' || c == b'\'' {
			match quote {
				None => quote = Some(c),
				Some(open) if open == c => quote = None,
				Some(_) => {}
			}
		} else if c == b'>' && quote.is_none() {
			return Some((&xml[from..i], i, true));
		}

		i += 1;
	}

	quote.is_none().then_some((&xml[from..], i, false))
}

/// `findInvalidReference`: whether every `&` in an attribute value starts a well-formed reference.
fn references_are_valid(value: &[u8]) -> bool {
	let mut i = 0;

	while let Some(at) = find(value, b"&", i) {
		let mut j = at + 1;

		if value.get(j) == Some(&b'#') {
			j += 1;
			let hex = value.get(j) == Some(&b'x');
			if hex {
				j += 1;
			}
			let start = j;
			while j < value.len()
				&& (if hex {
					value[j].is_ascii_hexdigit()
				} else {
					value[j].is_ascii_digit()
				}) {
				j += 1;
			}
			if j == start || value.get(j) != Some(&b';') {
				return false;
			}
		} else {
			let start = j;
			while j < value.len() && j - start < 20 && is_word(value[j]) {
				j += 1;
			}
			if j == start || value.get(j) != Some(&b';') {
				return false;
			}
		}

		i = at + 1;
	}

	true
}

/// One token of `scanAttributeTokens`.
struct Token<'a> {
	leading_space: bool,
	name: &'a [u8],
	equals: bool,
	value: Option<&'a [u8]>,
}

fn attribute_tokens(text: &[u8]) -> Vec<Token<'_>> {
	let mut tokens = Vec::new();
	let len = text.len();
	let mut i = 0;

	while i < len {
		let token_start = i;
		while i < len && is_space(text.get(i)) {
			i += 1;
		}
		if i >= len {
			break;
		}
		if text[i] == b'=' {
			i = token_start + 1;
			continue;
		}

		let leading_space = i > token_start;
		let name_start = i;
		while i < len && !is_space(text.get(i)) && text[i] != b'=' {
			i += 1;
		}
		let name = &text[name_start..i];

		let mut equals = false;
		let mut j = i;
		while j < len && is_space(text.get(j)) {
			j += 1;
		}
		if text.get(j) == Some(&b'=') {
			equals = true;
			i = j + 1;
		}

		let mut value = None;
		let mut k = i;
		while k < len && is_space(text.get(k)) {
			k += 1;
		}
		if let Some(&quote @ (b'"' | b'\'')) = text.get(k)
			&& let Some(close) = find(text, &[quote], k + 1)
		{
			value = Some(&text[k + 1..close]);
			i = close + 1;
		}

		tokens.push(Token {
			leading_space,
			name,
			equals,
			value,
		});
	}

	tokens
}

/// `AttributeStringValidator.validate`.
fn attributes_are_valid(attributes: &[u8], version: Version) -> bool {
	let mut seen: Vec<&[u8]> = Vec::new();

	for token in attribute_tokens(attributes) {
		if !token.leading_space || !token.equals {
			return false;
		}
		let Some(value) = token.value else {
			return false;
		};
		if !is_qname(&text(token.name), version) {
			return false;
		}
		if value.iter().any(|&b| is_illegal_control(b)) || !references_are_valid(value) {
			return false;
		}
		if token.name.starts_with(b"xmlns:") && value.is_empty() && version == Version::V10 {
			return false;
		}
		if seen.contains(&token.name) {
			return false;
		}
		seen.push(token.name);
	}

	true
}

/// `SyntaxValidator.validate` with the default options. `Some(())` when well-formed.
fn validate(xml: &str) -> Option<()> {
	let xml = xml.as_bytes();
	let xml = xml.strip_prefix("\u{feff}".as_bytes()).unwrap_or(xml);
	let (version, end) = declaration(xml)?;
	let xml = &xml[end..];
	let len = xml.len();
	let mut tags: Vec<String> = Vec::new();
	let mut tag_found = false;
	let mut i = 0;

	while i < len {
		if xml[i] == b'<' && xml.get(i + 1) == Some(&b'?') {
			i = read_pi(xml, i + 2, version)?;
		} else if xml[i] == b'<' {
			i += 1;

			if xml.get(i) == Some(&b'!') {
				if tags.is_empty() && xml[i - 1..].starts_with(b"<![CDATA[") {
					return None;
				}
				i = read_bang(xml, i)? + 1;
				continue;
			}

			let closing = xml.get(i) == Some(&b'/');
			if closing {
				i += 1;
			}

			let name_start = i;
			while i < len && !matches!(xml[i], b'>' | b' ' | b'\t' | b'\n' | b'\r') {
				i += 1;
			}
			let raw = text(&xml[name_start..i]);
			let mut name = crate::js::trim(&raw).to_owned();
			if name.ends_with('/') {
				name.pop();
				i -= 1;
			}
			if !is_qname(&name, version) {
				return None;
			}

			let (mut attributes, index, closed) = read_attribute_text(xml, i)?;
			i = index;

			if attributes.last() == Some(&b'/') {
				attributes = &attributes[..attributes.len() - 1];
				if !attributes_are_valid(attributes, version) {
					return None;
				}
				tag_found = true;
			} else if closing {
				if !closed || !crate::js::trim(&text(attributes)).is_empty() {
					return None;
				}
				let open = tags.pop()?;
				if open != name {
					return None;
				}
			} else {
				if !attributes_are_valid(attributes, version) {
					return None;
				}
				tags.push(name);
				tag_found = true;
			}

			// The text after the tag, comments and CDATA included.
			i += 1;
			while i < len {
				if xml[i] == b'<' {
					if xml.get(i + 1) == Some(&b'!') {
						if tags.is_empty() && xml[i..].starts_with(b"<![CDATA[") {
							return None;
						}
						i = read_bang(xml, i + 1)? + 1;
						continue;
					} else if xml.get(i + 1) == Some(&b'?') {
						i = read_pi(xml, i + 2, version)?;
					} else {
						break;
					}
				} else if xml[i] == b'&' {
					if tags.is_empty() {
						return None;
					}
					i = validate_ampersand(xml, i)?;
				} else {
					if is_illegal_control(xml[i]) {
						return None;
					}
					if tags.is_empty() && !is_space(xml.get(i)) {
						return None;
					}
				}
				i += 1;
			}
			continue;
		} else if !is_space(xml.get(i)) {
			return None;
		}

		i += 1;
	}

	(tag_found && tags.is_empty()).then_some(())
}

/// `fast-xml-parser`'s value of an attribute: trimmed, then the XML entities decoded once.
fn attribute_value(raw: &[u8]) -> String {
	let value = text(raw);
	let value = crate::js::trim(&value);
	let mut out = String::with_capacity(value.len());
	let mut rest = value;

	while let Some(at) = rest.find('&') {
		out.push_str(&rest[..at]);
		let after = &rest[at + 1..];
		let entity = [
			("amp;", '&'),
			("apos;", '\''),
			("gt;", '>'),
			("lt;", '<'),
			("quot;", '"'),
		]
		.into_iter()
		.find(|(name, _)| after.starts_with(name));

		if let Some((name, c)) = entity {
			out.push(c);
			rest = &after[name.len()..];
		} else {
			out.push('&');
			rest = after;
		}
	}

	out.push_str(rest);
	out
}

/// `fast-xml-parser` throws on these element names (`criticalProperties`).
const CRITICAL: [&str; 3] = ["__proto__", "constructor", "prototype"];

/// The element tree of a validated document.
/// `fast-xml-parser`'s default `maxNestedTags`.
const MAX_NESTED_TAGS: usize = 100;

fn build(xml: &[u8]) -> Option<Vec<Element>> {
	let mut stack: Vec<Element> = vec![Element::default()];
	let mut i = 0;
	let len = xml.len();

	while i < len {
		if xml[i] != b'<' {
			i += 1;
			continue;
		}

		match xml.get(i + 1) {
			Some(b'?') => i = find(xml, b"?>", i + 2)? + 2,
			Some(b'!') => {
				let close: &[u8] = if xml[i..].starts_with(b"<!--") {
					b"-->"
				} else {
					b"]]>"
				};
				i = find(xml, close, i + 2)? + close.len();
			}
			Some(b'/') => {
				let end = find(xml, b">", i)?;
				let element = stack.pop()?;
				stack.last_mut()?.children.push(element);
				i = end + 1;
			}
			_ => {
				// `readTagExp` throws for a tag without its `>`, which the validator lets through
				// when it ends the file.
				let (expression, end, closed) = read_attribute_text(xml, i + 1)?;
				if !closed {
					return None;
				}
				let raw = text(expression);
				let (raw, self_closing) = match raw.strip_suffix('/') {
					Some(rest) => (rest, true),
					None => (&*raw, false),
				};
				let (name, attributes) = match raw.find(crate::js::is_js_whitespace) {
					Some(at) => (&raw[..at], &raw[at..]),
					None => (raw, ""),
				};

				if CRITICAL.contains(&name) {
					return None;
				}

				let element = Element {
					name: name.to_owned(),
					attributes: attribute_tokens(attributes.as_bytes())
						.into_iter()
						.filter_map(|token| {
							Some((text(token.name).into_owned(), attribute_value(token.value?)))
						})
						.collect(),
					children: Vec::new(),
				};

				if self_closing {
					stack.last_mut()?.children.push(element);
				} else {
					// `maxNestedTags` (100): "Maximum nested tags exceeded" past 100 open parents,
					// which also bounds the tree's depth.
					if stack.len() - 1 > MAX_NESTED_TAGS {
						return None;
					}
					stack.push(element);
				}
				i = end + 1;
			}
		}
	}

	// The validator refused anything left open.
	(stack.len() == 1).then(|| stack.pop().map(|root| root.children))?
}

#[cfg(test)]
mod tests {
	use super::*;

	fn valid(xml: &str) -> bool {
		parse(xml).is_some()
	}

	#[test]
	fn refuses_what_the_validator_refuses() {
		assert!(valid("<opml/>"));
		assert!(valid(
			"<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<opml version=\"2.0\"><body><outline text=\"a &amp; b\" xmlUrl=\"x\"/></body></opml>"
		));
		assert!(valid("<opml></opml><extra/>"));
		assert!(valid("<a>&#65;&foo;</a>"));
		assert!(!valid("<opml>"));
		assert!(!valid("text<opml/>"));
		assert!(!valid("<opml a=1/>"));
		assert!(!valid("<opml a/>"));
		assert!(!valid("<opml a=\"1\" a=\"2\"/>"));
		assert!(!valid("<opml a=\"&x\"/>"));
		assert!(!valid("<a></b>"));
		assert!(!valid("<a>&;</a>"));
		assert!(!valid("<!DOCTYPE opml><opml/>"));
		assert!(!valid("<a><!-- x </a>"));
		assert!(!valid("<?xml version=\"2.0\"?><a/>"));
		assert!(!valid("<?xml encoding=\"x\" version=\"1.0\"?><a/>"));
		assert!(!valid("<constructor/>"));
		assert!(!valid(""));
	}

	#[test]
	fn builds_the_parser_s_values() {
		let Some(root) = parse(
			"<opml><body><outline xmlUrl=\"  a&amp;lt;&#65;  \"/><outline><outline title='t'/></outline></body></opml>",
		) else {
			panic!("valid")
		};
		let body = root[0]
			.named("body")
			.next()
			.unwrap_or_else(|| panic!("body"));
		let outlines: Vec<_> = body.named("outline").collect();
		assert_eq!(outlines[0].attribute("xmlUrl"), Some("a&lt;&#65;"));
		let nested = |depth| {
			format!(
				"<opml><body>{}{}</body></opml>",
				"<outline>".repeat(depth),
				"</outline>".repeat(depth)
			)
		};
		assert!(parse(&nested(99)).is_some());
		assert!(parse(&nested(100)).is_none());
		assert!(outlines[1].is_object());
		assert_eq!(
			outlines[1]
				.named("outline")
				.next()
				.and_then(|o| o.attribute("title")),
			Some("t")
		);
	}
}
