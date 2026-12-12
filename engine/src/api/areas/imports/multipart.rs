//! `Response.formData()` as Bun 1.4 parses a body: a port of `FormData.rs`
//! (`for_each_multipart_entry`) and `bun_core::util::form_data::Encoding::get`. The `multer` crate
//! reads multipart bodies by the RFC; Bun does not (it splits on `--boundary\r\n` up to the last
//! `--boundary--`, skips a part without a quoted `name`, keeps a backslash before a quote in a
//! file name, takes a part with an empty `filename` as a file without a name), and which files an
//! upload holds must come out as Bun reads them.

/// A part that is a file: its `filename` (`None` when empty: Bun's `File.name` is `undefined`) and
/// its bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FilePart {
	pub name: Option<String>,
	pub bytes: Vec<u8>,
}

/// Why `formData()` rejects: Bun's `TypeError`, whatever the cause.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Invalid;

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
	if needle.is_empty() || needle.len() > haystack.len() {
		return None;
	}

	haystack
		.windows(needle.len())
		.position(|window| window == needle)
}

fn rfind(haystack: &[u8], needle: &[u8]) -> Option<usize> {
	if needle.len() > haystack.len() {
		return None;
	}

	haystack
		.windows(needle.len())
		.rposition(|window| window == needle)
}

fn trim<'a>(mut value: &'a [u8], chars: &[u8]) -> &'a [u8] {
	while let [first, rest @ ..] = value
		&& chars.contains(first)
	{
		value = rest;
	}
	while let [rest @ .., last] = value
		&& chars.contains(last)
	{
		value = rest;
	}
	value
}

fn contains_ci(haystack: &[u8], needle: &[u8]) -> bool {
	haystack
		.windows(needle.len())
		.any(|window| window.eq_ignore_ascii_case(needle))
}

/// The next `;` outside an RFC 7230 quoted-string.
fn unquoted_semicolon(s: &[u8]) -> Option<usize> {
	let mut quoted = false;
	let mut i = 0;

	while i < s.len() {
		match s[i] {
			b'"' => quoted = !quoted,
			b'\\' if quoted => i += 1,
			b';' if !quoted => return Some(i),
			_ => {}
		}
		i += 1;
	}

	None
}

/// `get_boundary`: the `boundary` parameter of a `Content-Type`.
fn boundary(content_type: &[u8]) -> Option<&[u8]> {
	let mut rest = content_type;

	loop {
		let semi = unquoted_semicolon(rest)?;
		rest = &rest[semi + 1..];
		let mut param = rest;
		while let [b' ' | b'\t', tail @ ..] = param {
			param = tail;
		}
		let Some(eq) = param.iter().position(|&b| b == b'=') else {
			continue;
		};
		if !param[..eq].eq_ignore_ascii_case(b"boundary") {
			continue;
		}
		let begin = &param[eq + 1..];
		if begin.is_empty() {
			return None;
		}
		let end = begin.iter().position(|&b| b == b';').unwrap_or(begin.len());
		if begin[0] == b'"' {
			return (end > 1 && begin[end - 1] == b'"').then(|| &begin[1..end - 1]);
		}
		return Some(&begin[..end]);
	}
}

/// The parts named `files` that are files (`form.getAll('files').filter(v => v instanceof File)`).
pub fn files(content_type: &str, body: &[u8]) -> Result<Vec<FilePart>, Invalid> {
	let content_type = content_type.as_bytes();

	// `application/x-www-form-urlencoded` holds strings only.
	if contains_ci(content_type, b"application/x-www-form-urlencoded") {
		return Ok(Vec::new());
	}
	if !contains_ci(content_type, b"multipart/form-data") {
		return Err(Invalid);
	}

	let boundary = boundary(content_type).ok_or(Invalid)?;

	if boundary.len() + 4 > 76 {
		return Err(Invalid);
	}

	let final_boundary = [b"--", boundary, b"--"].concat();
	let end = rfind(body, &final_boundary).ok_or(Invalid)?;
	let slice = &body[..end];
	let separator = [b"--", boundary, b"\r\n"].concat();
	let mut out = Vec::new();

	for chunk in split(slice, &separator).skip(1) {
		let header_end = find(chunk, b"\r\n\r\n").ok_or(Invalid)?;
		let mut header_chunk = &chunk[..header_end + 2];
		let remain = &chunk[header_end + 4..];
		let mut name: &[u8] = b"";
		let mut filename: Option<&[u8]> = None;

		while !header_chunk.is_empty() && (filename.is_none() || name.is_empty()) {
			let line_end = find(header_chunk, b"\r\n").ok_or(Invalid)?;
			let line = &header_chunk[..line_end];
			header_chunk = &header_chunk[line_end + 2..];
			let colon = line.iter().position(|&b| b == b':').ok_or(Invalid)?;
			let key = &line[..colon];
			let mut value: &[u8] = line.get(colon + 1..).unwrap_or(b"");

			if !key.eq_ignore_ascii_case(b"content-disposition") {
				continue;
			}

			value = trim(value, b" \t");
			if value.len() >= 10 && value[..10].eq_ignore_ascii_case(b"form-data;") {
				value = trim(&value[10..], b" \t");
			}

			while let Some(eq) = value.iter().position(|&b| b == b'=') {
				let eq_key = trim(&value[..eq], b" \t;");
				value = &value[eq + 1..];
				if value.first() == Some(&b'"') {
					value = &value[1..];
				}

				let mut field = value;
				let mut i = 0;
				while i < field.len() {
					match field[i] {
						b'"' => {
							field = &field[..i];
							break;
						}
						b'\\' => i += usize::from(field.len() > i + 1 && field[i + 1] == b'"'),
						_ => {}
					}
					i += 1;
				}
				value = &value[(i + 1).min(value.len())..];

				if eq_key.eq_ignore_ascii_case(b"name") {
					name = field;
				} else if eq_key.eq_ignore_ascii_case(b"filename") {
					filename = Some(field);
				}

				if !name.is_empty() && filename.is_some() {
					break;
				}

				match value.iter().position(|&b| b == b';') {
					Some(semi) => value = &value[semi + 1..],
					None => break,
				}
			}
		}

		if name.is_empty() {
			continue;
		}

		let body = remain.strip_suffix(b"\r\n").unwrap_or(remain);

		if let Some(filename) = filename
			&& name == b"files"
		{
			out.push(FilePart {
				name: (!filename.is_empty())
					.then(|| String::from_utf8_lossy(filename).into_owned()),
				bytes: body.to_vec(),
			});
		}
	}

	Ok(out)
}

/// `strings::split`: the pieces between separators, empty ones included.
fn split<'a>(slice: &'a [u8], separator: &'a [u8]) -> impl Iterator<Item = &'a [u8]> + 'a {
	let mut rest = Some(slice);

	std::iter::from_fn(move || {
		let current = rest?;
		if let Some(at) = find(current, separator) {
			rest = Some(&current[at + separator.len()..]);
			Some(&current[..at])
		} else {
			rest = None;
			Some(current)
		}
	})
}

#[cfg(test)]
mod tests {
	use super::*;

	fn part(name: &str, filename: Option<&str>, body: &str) -> String {
		let filename = filename.map_or(String::new(), |f| format!("; filename=\"{f}\""));
		format!(
			"--XyZ\r\nContent-Disposition: form-data; name=\"{name}\"{filename}\r\nContent-Type: text/csv\r\n\r\n{body}\r\n"
		)
	}

	#[test]
	fn reads_bodies_as_bun_does() {
		let ct = "multipart/form-data; boundary=XyZ";
		let ok = format!(
			"{}{}{}--XyZ--\r\n",
			part("files", Some("a.csv"), "x,y"),
			part("other", Some("b"), "y"),
			part("files", Some(""), "z")
		);
		assert_eq!(
			files(ct, ok.as_bytes()),
			Ok(vec![
				FilePart {
					name: Some("a.csv".into()),
					bytes: b"x,y".to_vec()
				},
				FilePart {
					name: None,
					bytes: b"z".to_vec()
				},
			])
		);
		assert_eq!(
			files("Multipart/Form-Data; boundary=\"XyZ\"", ok.as_bytes()).map(|f| f.len()),
			Ok(2)
		);
		assert_eq!(files("multipart/form-data", ok.as_bytes()), Err(Invalid));
		assert_eq!(files("text/plain", ok.as_bytes()), Err(Invalid));
		assert_eq!(
			files("application/x-www-form-urlencoded", b"files=a"),
			Ok(vec![])
		);
		assert_eq!(
			files(ct, part("files", Some("a"), "x").as_bytes()),
			Err(Invalid)
		);
		assert_eq!(files(ct, b""), Err(Invalid));
		let escaped = "--XyZ\r\nContent-Disposition: form-data; name=\"files\"; filename=\"a\\\"b.csv\"\r\n\r\nx\r\n--XyZ--\r\n";
		assert_eq!(
			files(ct, escaped.as_bytes()).map(|f| f[0].name.clone()),
			Ok(Some("a\\\"b.csv".into()))
		);
		let lf =
			"--XyZ\nContent-Disposition: form-data; name=\"files\"; filename=\"a\"\n\nx\n--XyZ--\n";
		assert_eq!(files(ct, lf.as_bytes()), Ok(vec![]));
		let unquoted = "--XyZ\r\nContent-Disposition: form-data; name=files; filename=a.csv\r\n\r\nx\r\n--XyZ--\r\n";
		assert_eq!(files(ct, unquoted.as_bytes()), Ok(vec![]));
	}
}
