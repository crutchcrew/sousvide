//! Playlist order keys, as `server/playlist-rank.ts` makes them with `fractional-indexing` 4.0.0
//! (default alphabets: base-62 digits, `A`–`Z` `a`–`z` heads). A port of the library, branch for
//! branch, so a key the engine writes is the key Bun would have written: `rankAtTop`,
//! `rankBetween` and `rankSequence` are byte-identical (the tests replay keys the TS made).
//!
//! The library throws on a malformed key (a bad head, a trailing zero, `a >= b`); so does this,
//! and the route answers the app's 500. Keys are ASCII; a key with any other byte is refused here
//! (the library would compute garbage from it).

use std::fmt;

/// `BASE_62_DIGITS`: the digits of a key.
const DIGITS: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/// `BASE_52_DIGITS`: the heads of the integer part (`A`–`Z` negative, `a`–`z` positive).
const INT_DIGITS: &[u8; 52] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

const ZERO: u8 = b'0';

const LAST: u8 = b'z';

/// What the library throws.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RankError(pub String);

impl fmt::Display for RankError {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		write!(f, "playlist rank: {}", self.0)
	}
}

impl std::error::Error for RankError {}

type Key = Vec<u8>;

fn fail<T>(message: impl Into<String>) -> Result<T, RankError> {
	Err(RankError(message.into()))
}

fn text(bytes: &[u8]) -> String {
	String::from_utf8_lossy(bytes).into_owned()
}

/// `lookup[charCode]`: the digit's value, 0 for a byte outside the alphabet (a `Uint8Array`
/// lookup table reads 0 there).
fn digit_value(byte: u8) -> usize {
	DIGITS.iter().position(|&digit| digit == byte).unwrap_or(0)
}

fn int_value(byte: u8) -> usize {
	INT_DIGITS
		.iter()
		.position(|&digit| digit == byte)
		.unwrap_or(0)
}

/// `getIntegerLength(head)`.
fn integer_length(head: Option<u8>) -> Result<usize, RankError> {
	let Some(head) = head else {
		return fail("invalid order key head: undefined");
	};
	let index = int_value(head);

	if INT_DIGITS[index] != head {
		return fail(format!("invalid order key head: {}", char::from(head)));
	}

	let half = INT_DIGITS.len() / 2;

	Ok(if index < half {
		half - index + 1
	} else {
		index - half + 2
	})
}

/// `getIntegerPart(key)`.
fn integer_part(key: &[u8]) -> Result<&[u8], RankError> {
	let length = integer_length(key.first().copied())?;

	if length > key.len() {
		return fail(format!("invalid order key: {}", text(key)));
	}

	Ok(&key[..length])
}

/// `isSmallestInteger`: `A` and 26 zeros.
fn is_smallest_integer(key: &[u8]) -> bool {
	key.len() == 27 && key[0] == INT_DIGITS[0] && key[1..].iter().all(|&byte| byte == ZERO)
}

/// `validateOrderKey`.
fn validate_order_key(key: &[u8]) -> Result<(), RankError> {
	if is_smallest_integer(key) {
		return fail(format!("invalid order key: {}", text(key)));
	}

	let integer = integer_part(key)?;

	if key[integer.len()..].last() == Some(&ZERO) {
		return fail(format!("invalid order key: {}", text(key)));
	}

	Ok(())
}

/// `validateInteger`.
fn validate_integer(integer: &[u8]) -> Result<(), RankError> {
	if integer.len() != integer_length(integer.first().copied())? {
		return fail(format!(
			"invalid integer part of order key: {}",
			text(integer)
		));
	}

	Ok(())
}

/// `midpoint(a, b)`: digits strictly between the fractional parts `a` and `b` (`None` is the
/// end).
fn midpoint(a: &[u8], b: Option<&[u8]>) -> Result<Key, RankError> {
	if let Some(b) = b
		&& a >= b
	{
		return fail(format!("{} >= {}", text(a), text(b)));
	}

	if a.last() == Some(&ZERO) || b.is_some_and(|b| b.last() == Some(&ZERO)) {
		return fail("trailing zero");
	}

	if let Some(b) = b.filter(|b| !b.is_empty()) {
		let mut n = 0;

		while n < b.len() && a.get(n).copied().unwrap_or(ZERO) == b[n] {
			n += 1;
		}

		if n > 0 {
			let mut key = b[..n].to_vec();
			key.extend(midpoint(a.get(n..).unwrap_or_default(), Some(&b[n..]))?);

			return Ok(key);
		}
	}

	let digit_a = a.first().map_or(0, |&byte| digit_value(byte));
	let digit_b = match b {
		// `lookup[b.charCodeAt(0)]`; an empty `b` never gets here (`a >= ''` threw above)
		Some(b) => b.first().map_or(0, |&byte| digit_value(byte)),
		None => DIGITS.len(),
	};

	if digit_b > digit_a + 1 {
		// `Math.round(0.5 * (digitA + digitB))`: halves round up
		return Ok(vec![DIGITS[(digit_a + digit_b).div_ceil(2)]]);
	}

	if let Some(b) = b.filter(|b| b.len() > 1) {
		return Ok(b[..1].to_vec());
	}

	let mut key = vec![DIGITS[digit_a]];
	key.extend(midpoint(a.get(1..).unwrap_or_default(), None)?);

	Ok(key)
}

/// `incrementInteger(x)`, `None` past the largest integer.
fn increment_integer(x: &[u8]) -> Result<Option<Key>, RankError> {
	validate_integer(x)?;

	let head = x[0];
	let mut trailing = Vec::new();

	for i in (1..x.len()).rev() {
		let digit = digit_value(x[i]) + 1;

		if digit == DIGITS.len() {
			trailing.insert(0, ZERO);
		} else {
			let mut key = vec![head];
			key.extend_from_slice(&x[1..i]);
			key.push(DIGITS[digit]);
			key.extend(trailing);

			return Ok(Some(key));
		}
	}

	let head_index = int_value(head);

	if head_index == INT_DIGITS.len() - 1 {
		return Ok(None);
	}

	let next = INT_DIGITS[head_index + 1];
	let mut key = vec![next];
	key.extend(resize(
		trailing,
		integer_length(Some(next))?,
		integer_length(Some(head))?,
		ZERO,
	));

	Ok(Some(key))
}

/// `decrementInteger(x)`, `None` below the smallest integer.
fn decrement_integer(x: &[u8]) -> Result<Option<Key>, RankError> {
	validate_integer(x)?;

	let head = x[0];
	let mut trailing = Vec::new();

	for i in (1..x.len()).rev() {
		let digit = digit_value(x[i]);

		if digit == 0 {
			trailing.insert(0, LAST);
		} else {
			let mut key = vec![head];
			key.extend_from_slice(&x[1..i]);
			key.push(DIGITS[digit - 1]);
			key.extend(trailing);

			return Ok(Some(key));
		}
	}

	let head_index = int_value(head);

	if head_index == 0 {
		return Ok(None);
	}

	let previous = INT_DIGITS[head_index - 1];
	let mut key = vec![previous];
	key.extend(resize(
		trailing,
		integer_length(Some(previous))?,
		integer_length(Some(head))?,
		LAST,
	));

	Ok(Some(key))
}

/// The trailing digits under a new head: one more `fill` for a longer integer, one fewer digit
/// for a shorter one.
fn resize(mut trailing: Key, new_length: usize, old_length: usize, fill: u8) -> Key {
	match new_length.cmp(&old_length) {
		std::cmp::Ordering::Greater => trailing.push(fill),
		std::cmp::Ordering::Less => {
			if !trailing.is_empty() {
				trailing.remove(0);
			}
		}
		std::cmp::Ordering::Equal => {}
	}

	trailing
}

fn ascii(key: Option<&str>) -> Result<Option<&[u8]>, RankError> {
	match key {
		Some(key) if !key.is_ascii() => fail(format!("invalid order key: {key}")),
		key => Ok(key.map(str::as_bytes)),
	}
}

/// `generateKeyBetween(a, b)`: a key between `a` (the lower bound, `None` for the start) and `b`
/// (the upper bound, `None` for the end).
pub fn key_between(a: Option<&str>, b: Option<&str>) -> Result<String, RankError> {
	let (mut a, mut b) = (ascii(a)?, ascii(b)?);

	if let Some(a) = a {
		validate_order_key(a)?;
	}

	if let Some(b) = b {
		validate_order_key(b)?;
	}

	if let (Some(left), Some(right)) = (a, b)
		&& left > right
	{
		(a, b) = (Some(right), Some(left));
	}

	let key = match (a, b) {
		(None, None) => vec![INT_DIGITS[INT_DIGITS.len() / 2], DIGITS[0]],
		(None, Some(b)) => {
			let integer = integer_part(b)?;
			let fraction = &b[integer.len()..];

			if is_smallest_integer(integer) {
				let mut key = integer.to_vec();
				key.extend(midpoint(b"", Some(fraction))?);
				key
			} else if integer < b {
				integer.to_vec()
			} else {
				decrement_integer(integer)?
					.ok_or_else(|| RankError("cannot decrement any more".to_owned()))?
			}
		}
		(Some(a), None) => {
			let integer = integer_part(a)?;
			let fraction = &a[integer.len()..];

			if let Some(next) = increment_integer(integer)? {
				next
			} else {
				let mut key = integer.to_vec();
				key.extend(midpoint(fraction, None)?);
				key
			}
		}
		(Some(a), Some(b)) => {
			let integer_a = integer_part(a)?;
			let fraction_a = &a[integer_a.len()..];
			let integer_b = integer_part(b)?;
			let fraction_b = &b[integer_b.len()..];

			if integer_a == integer_b {
				let mut key = integer_a.to_vec();
				key.extend(midpoint(fraction_a, Some(fraction_b))?);
				key
			} else {
				let next = increment_integer(integer_a)?
					.ok_or_else(|| RankError("cannot increment any more".to_owned()))?;

				if next.as_slice() < b {
					next
				} else {
					let mut key = integer_a.to_vec();
					key.extend(midpoint(fraction_a, None)?);
					key
				}
			}
		}
	};

	Ok(text(&key))
}

/// `generateNKeysBetween(a, b, n)`: `n` distinct keys between `a` and `b`, in order.
pub fn keys_between(a: Option<&str>, b: Option<&str>, n: usize) -> Result<Vec<String>, RankError> {
	match n {
		0 => return Ok(Vec::new()),
		1 => return Ok(vec![key_between(a, b)?]),
		_ => {}
	}

	match (a, b) {
		(_, None) => {
			let mut key = key_between(a, None)?;
			let mut keys = vec![key.clone()];

			for _ in 1..n {
				key = key_between(Some(&key), None)?;
				keys.push(key.clone());
			}

			Ok(keys)
		}
		(None, Some(b)) => {
			let mut key = key_between(None, Some(b))?;
			let mut keys = vec![key.clone()];

			for _ in 1..n {
				key = key_between(None, Some(&key))?;
				keys.push(key.clone());
			}

			keys.reverse();
			Ok(keys)
		}
		(Some(a), Some(b)) => {
			let mid = n / 2;
			let key = key_between(Some(a), Some(b))?;
			let mut keys = keys_between(Some(a), Some(&key), mid)?;
			let after = keys_between(Some(&key), Some(b), n - mid - 1)?;
			keys.push(key);
			keys.extend(after);

			Ok(keys)
		}
	}
}

/// `rankAtTop`: a key above `first`, the playlist's current top (`None` when it is empty).
pub fn at_top(first: Option<&str>) -> Result<String, RankError> {
	key_between(None, first)
}

/// `rankBetween(above, below)`.
pub fn between(above: Option<&str>, below: Option<&str>) -> Result<String, RankError> {
	key_between(above, below)
}

/// `rankSequence(count)`: keys for a new playlist, top first.
pub fn sequence(count: usize) -> Result<Vec<String>, RankError> {
	keys_between(None, None, count)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[derive(serde::Deserialize)]
	struct Case {
		op: String,
		a: Option<String>,
		b: Option<String>,
		n: Option<usize>,
		/// The keys the TS made, or `null` where it threw.
		out: Option<Vec<String>>,
	}

	/// `tests/fixtures/playlist-ranks.json`, made by `tests/fixtures/playlist-ranks.ts` from the
	/// app's own `server/playlist-rank.ts` and `fractional-indexing`.
	#[test]
	fn keys_match_the_typescript_library() {
		let fixture = include_str!("../../../../tests/fixtures/playlist-ranks.json");
		let cases: Vec<Case> = serde_json::from_str(fixture).unwrap_or_else(|e| panic!("{e}"));
		assert!(cases.len() > 1000, "{}", cases.len());

		for case in &cases {
			let got = match case.op.as_str() {
				"between" => between(case.a.as_deref(), case.b.as_deref()).map(|key| vec![key]),
				"top" => at_top(case.b.as_deref()).map(|key| vec![key]),
				"sequence" => sequence(case.n.unwrap_or(0)),
				"keys" => keys_between(case.a.as_deref(), case.b.as_deref(), case.n.unwrap_or(0)),
				other => panic!("unknown op {other}"),
			};

			assert_eq!(
				got.ok(),
				case.out,
				"{} {:?} {:?} {:?}",
				case.op,
				case.a,
				case.b,
				case.n
			);
		}
	}

	#[test]
	fn the_common_keys() {
		assert_eq!(at_top(None).as_deref(), Ok("a0"));
		assert_eq!(at_top(Some("a0")).as_deref(), Ok("Zz"));
		assert_eq!(between(Some("a0"), None).as_deref(), Ok("a1"));
		assert_eq!(between(Some("a0"), Some("a1")).as_deref(), Ok("a0V"));
		assert_eq!(
			sequence(3).map(|keys| keys.join(",")).as_deref(),
			Ok("a0,a1,a2")
		);
		assert!(between(Some("a1"), Some("a1")).is_err());
		assert!(between(Some("a10"), None).is_err());
		assert!(at_top(Some("é")).is_err());
	}
}
