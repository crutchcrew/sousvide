//! A JSON value as JavaScript holds it after `JSON.parse`, written back as `JSON.stringify` writes
//! it. The preferences column and the API tokens' scopes are JSON the app reads, spreads and writes
//! again, so their key order must be the object's own: insertion order, except that keys which are
//! array indices (`"0"`, `"17"`) come first, in ascending order. `serde_json::Value` sorts keys, so
//! the account area keeps its JSON in [`Js`].

use std::fmt;

use serde::de::{Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};

use crate::api::json::{js_number, string};

/// A parsed JSON value.
#[derive(Debug, Clone, PartialEq)]
pub enum Js {
	Null,
	Bool(bool),
	/// Every number is an `f64`, as in JavaScript.
	Number(f64),
	String(String),
	Array(Vec<Js>),
	Object(JsObject),
}

/// An object's own properties, in JavaScript's order.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct JsObject(Vec<(String, Js)>);

/// `key` as an array index (`CanonicalNumericIndexString` below 2³² − 1), which orders it first.
fn array_index(key: &str) -> Option<u32> {
	let canonical =
		key == "0" || (!key.starts_with('0') && key.bytes().all(|b| b.is_ascii_digit()));

	if !canonical || key.is_empty() || key.len() > 10 {
		return None;
	}

	key.parse::<u64>()
		.ok()
		.filter(|index| *index < u64::from(u32::MAX))
		.and_then(|index| u32::try_from(index).ok())
}

impl JsObject {
	#[must_use]
	pub fn new() -> Self {
		Self::default()
	}

	#[must_use]
	pub fn get(&self, key: &str) -> Option<&Js> {
		self.0
			.iter()
			.find(|(name, _)| name == key)
			.map(|(_, value)| value)
	}

	#[must_use]
	pub fn is_empty(&self) -> bool {
		self.0.is_empty()
	}

	#[must_use]
	pub fn contains(&self, key: &str) -> bool {
		self.get(key).is_some()
	}

	/// `object[key] = value`: an existing key keeps its place; a new one goes where JavaScript
	/// puts it.
	pub fn set(&mut self, key: impl Into<String>, value: Js) {
		let key = key.into();

		if let Some(slot) = self.0.iter_mut().find(|(name, _)| *name == key) {
			slot.1 = value;
			return;
		}

		let Some(index) = array_index(&key) else {
			self.0.push((key, value));
			return;
		};

		let at = self
			.0
			.iter()
			.position(|(name, _)| array_index(name).is_none_or(|other| other > index))
			.unwrap_or(self.0.len());

		self.0.insert(at, (key, value));
	}

	/// The properties in order.
	pub fn iter(&self) -> impl Iterator<Item = (&str, &Js)> {
		self.0.iter().map(|(name, value)| (name.as_str(), value))
	}

	/// `{ ...self, ...other }`.
	pub fn spread(&mut self, other: &Self) {
		for (key, value) in other.iter() {
			self.set(key, value.clone());
		}
	}
}

impl Js {
	#[must_use]
	pub fn as_object(&self) -> Option<&JsObject> {
		match self {
			Self::Object(object) => Some(object),
			_ => None,
		}
	}

	/// `JSON.stringify(value)`.
	#[must_use]
	pub fn stringify(&self) -> String {
		let mut out = String::new();
		self.write(&mut out);
		out
	}

	fn write(&self, out: &mut String) {
		match self {
			Self::Bool(value) => out.push_str(if *value { "true" } else { "false" }),
			Self::Number(value) if value.is_finite() => out.push_str(&js_number(*value)),
			// `JSON.stringify` writes a non-finite number as null
			Self::Null | Self::Number(_) => out.push_str("null"),
			Self::String(value) => out.push_str(&string(value)),
			Self::Array(items) => {
				out.push('[');

				for (index, item) in items.iter().enumerate() {
					if index > 0 {
						out.push(',');
					}

					item.write(out);
				}

				out.push(']');
			}
			Self::Object(object) => {
				out.push('{');

				for (index, (key, value)) in object.iter().enumerate() {
					if index > 0 {
						out.push(',');
					}

					out.push_str(&string(key));
					out.push(':');
					value.write(out);
				}

				out.push('}');
			}
		}
	}

	/// `JSON.parse(text)` of JSON the app stored (`JSON.stringify`'s output), or `None` where this
	/// parser and JavaScript's could disagree (invalid JSON, a lone surrogate escape, a number out
	/// of range, nesting past 128 levels): the caller hands the request to Bun. A request body is
	/// read by [`crate::api::body`] instead, which takes all of these as `JSON.parse` does.
	#[must_use]
	pub fn parse(text: &str) -> Option<Self> {
		serde_json::from_str(text).ok()
	}
}

impl From<crate::api::body::Js> for Js {
	/// A request body's value with the keys in JavaScript's order. The body parser nests at most
	/// a few dozen levels (deeper containers stand as empty ones), so the recursion is bounded.
	fn from(value: crate::api::body::Js) -> Self {
		use crate::api::body::Js as Body;

		match value {
			Body::Null => Self::Null,
			Body::Bool(value) => Self::Bool(value),
			Body::Number(value) => Self::Number(value),
			Body::String(value) => Self::String(value),
			Body::Array(items) => Self::Array(items.into_iter().map(Self::from).collect()),
			Body::Object(entries) => {
				let mut object = JsObject::new();

				for (key, value) in entries {
					object.set(key, Self::from(value));
				}

				Self::Object(object)
			}
		}
	}
}

impl serde::Serialize for Js {
	fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
		serde_json::value::RawValue::from_string(self.stringify())
			.map_err(serde::ser::Error::custom)?
			.serialize(serializer)
	}
}

struct JsVisitor;

impl<'de> Visitor<'de> for JsVisitor {
	type Value = Js;

	fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
		formatter.write_str("a JSON value")
	}

	fn visit_unit<E>(self) -> Result<Js, E> {
		Ok(Js::Null)
	}

	fn visit_bool<E>(self, value: bool) -> Result<Js, E> {
		Ok(Js::Bool(value))
	}

	#[expect(
		clippy::cast_precision_loss,
		reason = "JSON.parse rounds every number to the nearest f64 too"
	)]
	fn visit_u64<E>(self, value: u64) -> Result<Js, E> {
		Ok(Js::Number(value as f64))
	}

	#[expect(
		clippy::cast_precision_loss,
		reason = "JSON.parse rounds every number to the nearest f64 too"
	)]
	fn visit_i64<E>(self, value: i64) -> Result<Js, E> {
		Ok(Js::Number(value as f64))
	}

	fn visit_f64<E>(self, value: f64) -> Result<Js, E> {
		Ok(Js::Number(value))
	}

	fn visit_str<E>(self, value: &str) -> Result<Js, E> {
		Ok(Js::String(value.to_owned()))
	}

	fn visit_string<E>(self, value: String) -> Result<Js, E> {
		Ok(Js::String(value))
	}

	fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Js, A::Error> {
		let mut items = Vec::new();

		while let Some(item) = seq.next_element()? {
			items.push(item);
		}

		Ok(Js::Array(items))
	}

	fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Js, A::Error> {
		let mut object = JsObject::new();

		// A repeated key keeps its first place and takes the last value, as `JSON.parse` does
		while let Some((key, value)) = map.next_entry::<String, Js>()? {
			object.set(key, value);
		}

		Ok(Js::Object(object))
	}
}

impl<'de> Deserialize<'de> for Js {
	fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
		deserializer.deserialize_any(JsVisitor)
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn keeps_javascript_s_key_order() {
		let parsed = Js::parse(r#"{"b":1,"2":true,"a":[1.5,"x"],"1":null,"b":2,"01":0}"#)
			.unwrap_or_else(|| panic!("parses"));
		assert_eq!(
			parsed.stringify(),
			r#"{"1":null,"2":true,"b":2,"a":[1.5,"x"],"01":0}"#
		);
	}

	#[test]
	fn writes_numbers_and_strings_as_json_stringify() {
		let parsed =
			Js::parse(r#"[1e21,1e-7,-0,0.1,"\u0001é\u2028"]"#).unwrap_or_else(|| panic!("parses"));
		assert_eq!(
			parsed.stringify(),
			"[1e+21,1e-7,0,0.1,\"\\u0001é\u{2028}\"]"
		);
	}

	#[test]
	fn refuses_what_javascript_reads_differently() {
		assert!(Js::parse(r#""\ud800""#).is_none());
		assert!(Js::parse("{").is_none());
	}
}
