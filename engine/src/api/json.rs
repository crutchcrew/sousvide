//! JSON exactly as `JSON.stringify` writes it, for byte-for-byte parity with the app's responses.
//!
//! Response bodies are `serde::Serialize` structs written with `serde_json::to_string` (compact,
//! fields in declaration order, which is the key order of the TS object literal). `serde_json` escapes
//! strings as `JSON.stringify` does (`\"`, `\\`, `\b\f\n\r\t`, other controls as lowercase `\u00xx`,
//! nothing else). Two kinds of value need help:
//!
//! - **Dates.** drizzle's `timestamp_ms` columns read as `Date`, which serialize through
//!   `toISOString()`. Wrap the column's milliseconds in [`IsoDate`].
//! - **Numbers.** JavaScript has one number type, printed by `Number.prototype.toString`: `600`,
//!   `1.5`, `1e+21`, `1e-7`. Integer columns read as `i64` serialize the same way already; a value
//!   that may be `REAL` (or an `f64` computed in Rust) goes through [`JsNumber`].
//!
//! Key order: write the struct's fields in the order the TS object literal lists them, and keep
//! `Object.assign`'s position (a key that is reassigned keeps its first position).

use std::fmt::Write as _;

use rusqlite::types::ValueRef;
use serde::{Serialize, Serializer};
use serde_json::value::RawValue;

/// `JSON.stringify(text)`.
#[must_use]
pub fn string(text: &str) -> String {
	serde_json::to_string(text).unwrap_or_else(|_| String::from("\"\""))
}

/// A `Date`, serialized as `toISOString()` does: `2026-12-12T08:30:00.000Z`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IsoDate(pub i64);

impl Serialize for IsoDate {
	fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
		match iso_string(self.0) {
			Some(text) => serializer.serialize_str(&text),
			// `toISOString` throws on an invalid date; the route then answers 500
			None => Err(serde::ser::Error::custom("Invalid time value")),
		}
	}
}

/// The largest time a `Date` holds (±8.64e15 ms).
const MAX_DATE_MS: i64 = 8_640_000_000_000_000;

/// `new Date(ms).toISOString()`, or `None` where it throws (`RangeError: Invalid time value`).
#[must_use]
pub fn iso_string(ms: i64) -> Option<String> {
	if !(-MAX_DATE_MS..=MAX_DATE_MS).contains(&ms) {
		return None;
	}

	let days = ms.div_euclid(86_400_000);
	let in_day = ms.rem_euclid(86_400_000);
	let (year, month, day) = civil_from_days(days);
	let mut text = String::with_capacity(27);

	if (0..=9999).contains(&year) {
		let _ = write!(text, "{year:04}");
	} else if year < 0 {
		let _ = write!(text, "-{:06}", -year);
	} else {
		let _ = write!(text, "+{year:06}");
	}

	let _ = write!(
		text,
		"-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
		in_day / 3_600_000,
		in_day / 60_000 % 60,
		in_day / 1000 % 60,
		in_day % 1000
	);

	Some(text)
}

/// Days since 1970-01-01 to (year, month, day), proleptic Gregorian (Howard Hinnant's algorithm).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
	let z = days + 719_468;
	let era = z.div_euclid(146_097);
	let doe = z.rem_euclid(146_097);
	let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
	let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
	let mp = (5 * doy + 2) / 153;
	let day = doy - (153 * mp + 2) / 5 + 1;
	let month = if mp < 10 { mp + 3 } else { mp - 9 };
	let year = yoe + era * 400 + i64::from(month <= 2);

	(year, month, day)
}

/// A JavaScript number, serialized as `JSON.stringify` writes it (`null` for `NaN` and the
/// infinities).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum JsNumber {
	Int(i64),
	Float(f64),
}

impl JsNumber {
	/// A SQLite value as `bun:sqlite` reads it into a number: `INTEGER` and `REAL` as they are; `None`
	/// for `NULL`, text and blobs (columns of a numeric type hold neither).
	#[must_use]
	pub fn from_sql(value: ValueRef<'_>) -> Option<Self> {
		match value {
			ValueRef::Integer(integer) => Some(Self::Int(integer)),
			ValueRef::Real(real) => Some(Self::Float(real)),
			_ => None,
		}
	}

	/// `String(number)`.
	#[must_use]
	pub fn to_js_string(self) -> String {
		match self {
			Self::Int(integer) => js_number(integer_f64(integer)),
			Self::Float(float) => js_number(float),
		}
	}
}

#[expect(
	clippy::cast_precision_loss,
	reason = "JavaScript reads every SQLite integer as a double too"
)]
fn integer_f64(integer: i64) -> f64 {
	integer as f64
}

impl Serialize for JsNumber {
	fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
		let finite = match self {
			Self::Int(_) => true,
			Self::Float(float) => float.is_finite(),
		};

		if !finite {
			return serializer.serialize_unit();
		}

		let raw = RawValue::from_string(self.to_js_string()).map_err(serde::ser::Error::custom)?;

		raw.serialize(serializer)
	}
}

/// `Number.prototype.toString()` (radix 10) for a finite number, per ECMA-262 `Number::toString`.
#[must_use]
pub fn js_number(value: f64) -> String {
	if value == 0.0 {
		return String::from("0");
	}

	if !value.is_finite() {
		return String::from(if value.is_nan() {
			"NaN"
		} else if value > 0.0 {
			"Infinity"
		} else {
			"-Infinity"
		});
	}

	// Rust's `{:e}` writes the shortest digits that round-trip, as ECMAScript requires
	let scientific = format!("{:e}", value.abs());
	let (mantissa, exponent) = scientific.split_once('e').unwrap_or((&scientific, "0"));
	let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
	let k = i64::try_from(digits.len()).unwrap_or(i64::MAX);
	let n = exponent.parse::<i64>().unwrap_or(0) + 1;
	let mut out = String::new();

	if value < 0.0 {
		out.push('-');
	}

	if k <= n && n <= 21 {
		out.push_str(&digits);
		out.extend(std::iter::repeat_n(
			'0',
			usize::try_from(n - k).unwrap_or(0),
		));
	} else if 0 < n && n <= 21 {
		let split = usize::try_from(n).unwrap_or(0);
		out.push_str(&digits[..split]);
		out.push('.');
		out.push_str(&digits[split..]);
	} else if -6 < n && n <= 0 {
		out.push_str("0.");
		out.extend(std::iter::repeat_n('0', usize::try_from(-n).unwrap_or(0)));
		out.push_str(&digits);
	} else {
		out.push_str(&digits[..1]);

		if k > 1 {
			out.push('.');
			out.push_str(&digits[1..]);
		}

		let _ = write!(
			out,
			"e{}{}",
			if n - 1 < 0 { '-' } else { '+' },
			(n - 1).abs()
		);
	}

	out
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn dates_print_like_to_iso_string() {
		assert_eq!(iso_string(0).as_deref(), Some("1970-01-01T00:00:00.000Z"));
		assert_eq!(
			iso_string(1_797_055_343_146).as_deref(),
			Some("2026-12-12T06:02:23.146Z")
		);
		assert_eq!(iso_string(-1).as_deref(), Some("1969-12-31T23:59:59.999Z"));
		assert_eq!(
			iso_string(951_782_400_000).as_deref(),
			Some("2000-02-29T00:00:00.000Z")
		);
		assert_eq!(
			iso_string(253_402_300_800_000).as_deref(),
			Some("+010000-01-01T00:00:00.000Z")
		);
		assert_eq!(
			iso_string(-62_198_755_200_000).as_deref(),
			Some("-000001-01-01T00:00:00.000Z")
		);
		assert_eq!(iso_string(MAX_DATE_MS + 1), None);
	}

	#[test]
	fn numbers_print_like_javascript() {
		for (value, text) in [
			(600.0, "600"),
			(1.5, "1.5"),
			(-0.25, "-0.25"),
			(0.1 + 0.2, "0.30000000000000004"),
			(1e21, "1e+21"),
			(1e20, "100000000000000000000"),
			(123_456_789_012_345_680_000.0, "123456789012345680000"),
			(1e-7, "1e-7"),
			(1.5e-7, "1.5e-7"),
			(0.000_001, "0.000001"),
			(5e-324, "5e-324"),
			(1.797_693_134_862_315_7e308, "1.7976931348623157e+308"),
			(-0.0, "0"),
		] {
			assert_eq!(js_number(value), text, "{value:e}");
		}
	}

	#[test]
	fn serializes_numbers_and_dates() {
		#[derive(Serialize)]
		struct Row {
			a: JsNumber,
			b: JsNumber,
			c: JsNumber,
			at: IsoDate,
		}

		let row = Row {
			a: JsNumber::Int(42),
			b: JsNumber::Float(2.5),
			c: JsNumber::Float(f64::NAN),
			at: IsoDate(0),
		};

		assert_eq!(
			serde_json::to_string(&row).ok().as_deref(),
			Some(r#"{"a":42,"b":2.5,"c":null,"at":"1970-01-01T00:00:00.000Z"}"#)
		);
	}

	#[test]
	fn strings_escape_like_json_stringify() {
		assert_eq!(
			string("a\u{1}b\u{7f}\u{2028}/"),
			"\"a\\u0001b\u{7f}\u{2028}/\""
		);
	}
}
