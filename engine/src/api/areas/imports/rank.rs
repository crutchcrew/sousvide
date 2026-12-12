//! `fractional-indexing` 4.0.0, the keys of `playlist_videos.rank` (`server/playlist-rank.ts`):
//! the paths the import takes, `generateKeyBetween(null, b)`, `generateKeyBetween(a, null)` and
//! `generateNKeysBetween(null, b, n)`, with base-62 digits and base-52 integer heads.

const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const INT_DIGITS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const SMALLEST_INTEGER: &str = "A00000000000000000000000000";

fn digit(byte: u8) -> usize {
	DIGITS.iter().position(|&d| d == byte).unwrap_or(0)
}

fn int_digit(byte: u8) -> usize {
	INT_DIGITS.iter().position(|&d| d == byte).unwrap_or(0)
}

fn bad(what: &str, key: &str) -> String {
	format!("{what}: {key}")
}

fn integer_length(head: u8) -> Result<usize, String> {
	let i = int_digit(head);

	if INT_DIGITS[i] != head {
		return Err(bad("invalid order key head", &char::from(head).to_string()));
	}

	let half = INT_DIGITS.len() / 2;
	Ok(if i < half { half - i + 1 } else { i - half + 2 })
}

fn integer_part(key: &str) -> Result<&str, String> {
	let length = integer_length(
		*key.as_bytes()
			.first()
			.ok_or_else(|| bad("invalid order key", key))?,
	)?;

	key.get(..length)
		.ok_or_else(|| bad("invalid order key", key))
}

fn validate_order_key(key: &str) -> Result<(), String> {
	if key == SMALLEST_INTEGER {
		return Err(bad("invalid order key", key));
	}

	let integer = integer_part(key)?;

	if key[integer.len()..].ends_with('0') {
		return Err(bad("invalid order key", key));
	}

	Ok(())
}

fn validate_integer(integer: &str) -> Result<(), String> {
	if integer.len() != integer_length(integer.as_bytes()[0])? {
		return Err(bad("invalid integer part of order key", integer));
	}

	Ok(())
}

fn midpoint(a: &str, b: Option<&str>) -> Result<String, String> {
	if let Some(b) = b
		&& a >= b
	{
		return Err(format!("{a} >= {b}"));
	}

	let nonempty_b = b.filter(|b| !b.is_empty());

	if a.ends_with('0') || nonempty_b.is_some_and(|b| b.ends_with('0')) {
		return Err(String::from("trailing zero"));
	}

	if let Some(b) = nonempty_b {
		let (ab, bb) = (a.as_bytes(), b.as_bytes());
		let mut n = 0;
		while n < bb.len() && ab.get(n).copied().unwrap_or(b'0') == bb[n] {
			n += 1;
		}
		if n > 0 {
			// `a.slice(n)`: empty once `a` is used up.
			let rest = a.get(n..).unwrap_or("");
			return Ok(format!("{}{}", &b[..n], midpoint(rest, Some(&b[n..]))?));
		}
	}

	let digit_a = a.bytes().next().map_or(0, digit);
	// `lookup[b.charCodeAt(0)]` of an empty `b` is `undefined`: the difference is `NaN`.
	let digit_b = match b {
		Some(b) => b.bytes().next().map(digit),
		None => Some(DIGITS.len()),
	};

	if let Some(digit_b) = digit_b
		&& digit_b > digit_a + 1
	{
		// `Math.round(0.5 * (a + b))`: halves round up.
		let mid = (digit_a + digit_b).div_ceil(2);
		return Ok(char::from(DIGITS[mid]).to_string());
	}

	match nonempty_b {
		Some(b) if b.len() > 1 => Ok(b[..1].to_owned()),
		_ => Ok(format!(
			"{}{}",
			char::from(DIGITS[digit_a]),
			midpoint(a.get(1..).unwrap_or(""), None)?
		)),
	}
}

fn increment_integer(x: &str) -> Result<Option<String>, String> {
	validate_integer(x)?;
	let bytes = x.as_bytes();
	let head = bytes[0];
	let mut trailing = String::new();

	for i in (1..bytes.len()).rev() {
		let d = digit(bytes[i]) + 1;
		if d == DIGITS.len() {
			trailing.insert(0, '0');
		} else {
			return Ok(Some(format!(
				"{}{}{}{trailing}",
				char::from(head),
				&x[1..i],
				char::from(DIGITS[d])
			)));
		}
	}

	let head_index = int_digit(head);
	if head_index == INT_DIGITS.len() - 1 {
		return Ok(None);
	}

	let h = INT_DIGITS[head_index + 1];
	let grows = integer_length(h)?.cmp(&integer_length(head)?);

	Ok(Some(match grows {
		std::cmp::Ordering::Greater => format!("{}{trailing}0", char::from(h)),
		std::cmp::Ordering::Less => format!("{}{}", char::from(h), trailing.get(1..).unwrap_or("")),
		std::cmp::Ordering::Equal => format!("{}{trailing}", char::from(h)),
	}))
}

fn decrement_integer(x: &str) -> Result<Option<String>, String> {
	validate_integer(x)?;
	let bytes = x.as_bytes();
	let head = bytes[0];
	let mut trailing = String::new();

	for i in (1..bytes.len()).rev() {
		match digit(bytes[i]).checked_sub(1) {
			None => trailing.insert(0, 'z'),
			Some(d) => {
				return Ok(Some(format!(
					"{}{}{}{trailing}",
					char::from(head),
					&x[1..i],
					char::from(DIGITS[d])
				)));
			}
		}
	}

	let head_index = int_digit(head);
	if head_index == 0 {
		return Ok(None);
	}

	let h = INT_DIGITS[head_index - 1];
	let grows = integer_length(h)?.cmp(&integer_length(head)?);

	Ok(Some(match grows {
		std::cmp::Ordering::Greater => format!("{}{trailing}z", char::from(h)),
		std::cmp::Ordering::Less => format!("{}{}", char::from(h), trailing.get(1..).unwrap_or("")),
		std::cmp::Ordering::Equal => format!("{}{trailing}", char::from(h)),
	}))
}

/// `generateKeyBetween(a, b)` where one side is open.
pub fn key_between(a: Option<&str>, b: Option<&str>) -> Result<String, String> {
	if let Some(a) = a {
		validate_order_key(a)?;
	}
	if let Some(b) = b {
		validate_order_key(b)?;
	}

	match (a, b) {
		(None, None) => Ok(String::from("a0")),
		(None, Some(b)) => {
			let ib = integer_part(b)?;
			let fb = &b[ib.len()..];

			if ib == SMALLEST_INTEGER {
				return Ok(format!("{ib}{}", midpoint("", Some(fb))?));
			}
			if ib < b {
				return Ok(ib.to_owned());
			}

			decrement_integer(ib)?.ok_or_else(|| String::from("cannot decrement any more"))
		}
		(Some(a), None) => {
			let ia = integer_part(a)?;
			let fa = &a[ia.len()..];

			match increment_integer(ia)? {
				Some(i) => Ok(i),
				None => Ok(format!("{ia}{}", midpoint(fa, None)?)),
			}
		}
		(Some(_), Some(_)) => Err(String::from("both bounds are not used by the import")),
	}
}

/// `generateNKeysBetween(null, b, n)`: `n` keys above `b`, ascending.
pub fn keys_above(b: Option<&str>, n: usize) -> Result<Vec<String>, String> {
	if n == 0 {
		return Ok(Vec::new());
	}
	if n == 1 {
		return Ok(vec![key_between(None, b)?]);
	}

	let mut keys = Vec::with_capacity(n);

	if b.is_none() {
		let mut c = key_between(None, None)?;
		keys.push(c.clone());
		for _ in 1..n {
			c = key_between(Some(&c), None)?;
			keys.push(c.clone());
		}
		return Ok(keys);
	}

	let mut c = key_between(None, b)?;
	keys.push(c.clone());
	for _ in 1..n {
		c = key_between(None, Some(&c))?;
		keys.push(c.clone());
	}
	keys.reverse();

	Ok(keys)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn generates_the_library_s_keys() {
		assert_eq!(
			keys_above(None, 3),
			Ok(vec!["a0".into(), "a1".into(), "a2".into()])
		);
		assert_eq!(
			keys_above(Some("a0"), 2),
			Ok(vec!["Zy".into(), "Zz".into()])
		);
		assert_eq!(key_between(None, Some("a1V")), Ok("a1".into()));
		assert_eq!(key_between(None, Some("Zz")), Ok("Zy".into()));
		assert_eq!(key_between(None, Some("Z0")), Ok("Yzz".into()));
		assert_eq!(key_between(Some("az"), None), Ok("b00".into()));
		assert_eq!(key_between(Some("d0001"), None), Ok("d0002".into()));
		assert_eq!(
			key_between(None, Some("A000000000000000000000000001")),
			Ok("A000000000000000000000000000V".into())
		);
		assert!(key_between(None, Some(SMALLEST_INTEGER)).is_err());
	}
}
