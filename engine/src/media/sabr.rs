//! The SABR response scanner, ported from `features/player/server/sabr-logging.ts`.
//!
//! A SABR `POST /videoplayback` answers with UMP: a stream of parts, each a UMP varint type, a UMP
//! varint size and a payload. The scanner watches the framing as the bytes pass through, keeps only
//! the small control parts it reports on (never media), and at the end logs one `[sabr]` line when
//! something looks wrong. It also tells Bun when googlevideo ignored a PO token Bun minted, which is
//! how Bun's minter notices it must start over (`reportIgnoredToken`).
//!
//! The protobuf messages are read with a small reader that follows `ts-proto`'s decoders: fields
//! with an unexpected wire type are skipped, a zero tag or an end-group tag ends a message, and
//! running out of bytes is an error. Messages the scanner doesn't read are only walked, so malformed
//! data nested two levels down in them may go unnoticed here where `ts-proto` would throw.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::time::Instant;

use url::Url;

/// Part types whose payload (at most 4096 bytes) is kept to be decoded.
const SMALL_PART_TYPES: [u64; 7] = [20, 35, 43, 44, 46, 57, 58];

/// `requestNumber`: the `rn` query parameter when it is 1–10 digits.
#[must_use]
pub fn request_number(target: &Url) -> Option<u64> {
	let rn = target
		.query_pairs()
		.find(|(key, _)| key == "rn")
		.map(|(_, value)| value)?;

	(!rn.is_empty() && rn.len() <= 10 && rn.bytes().all(|byte| byte.is_ascii_digit()))
		.then(|| rn.parse().ok())
		.flatten()
}

// ---------- protobuf ----------

#[derive(Debug)]
struct Malformed;

struct Reader<'a> {
	bytes: &'a [u8],
	pos: usize,
}

impl<'a> Reader<'a> {
	fn new(bytes: &'a [u8]) -> Self {
		Self { bytes, pos: 0 }
	}

	fn varint(&mut self) -> Result<u64, Malformed> {
		let mut value = 0_u64;

		for shift in 0..10 {
			let byte = *self.bytes.get(self.pos).ok_or(Malformed)?;
			self.pos += 1;
			value |= u64::from(byte & 0x7f) << (7 * shift);

			if byte & 0x80 == 0 {
				return Ok(value);
			}
		}

		Err(Malformed)
	}

	fn tag(&mut self) -> Result<u32, Malformed> {
		// `uint32()` keeps the low 32 bits
		Ok((self.varint()? & 0xffff_ffff) as u32)
	}

	fn take(&mut self, length: usize) -> Result<&'a [u8], Malformed> {
		let end = self.pos.checked_add(length).ok_or(Malformed)?;
		let slice = self.bytes.get(self.pos..end).ok_or(Malformed)?;
		self.pos = end;
		Ok(slice)
	}

	fn length_delimited(&mut self) -> Result<&'a [u8], Malformed> {
		let length = usize::try_from(self.tag()?).map_err(|_| Malformed)?;
		self.take(length)
	}

	fn skip(&mut self, wire_type: u32, depth: u32) -> Result<(), Malformed> {
		match wire_type {
			0 => self.varint().map(|_| ()),
			1 => self.take(8).map(|_| ()),
			2 => self.length_delimited().map(|_| ()),
			3 => {
				if depth > 100 {
					return Err(Malformed);
				}

				loop {
					let tag = self.tag()?;

					if tag & 7 == 4 {
						return Ok(());
					}

					self.skip(tag & 7, depth + 1)?;
				}
			}
			5 => self.take(4).map(|_| ()),
			_ => Err(Malformed),
		}
	}
}

/// Walks one message, handing each field to `field` (`field number`, `wire type`, reader). `field`
/// returns `true` when it consumed the value; otherwise the value is skipped.
fn walk<'a>(
	bytes: &'a [u8],
	mut field: impl FnMut(u32, u32, &mut Reader<'a>) -> Result<bool, Malformed>,
) -> Result<(), Malformed> {
	let mut reader = Reader::new(bytes);

	while reader.pos < bytes.len() {
		let tag = reader.tag()?;

		if field(tag >> 3, tag & 7, &mut reader)? {
			continue;
		}

		if tag & 7 == 4 || tag == 0 {
			break;
		}

		reader.skip(tag & 7, 0)?;
	}

	Ok(())
}

/// A message the scanner only checks for well-formedness.
fn validate(bytes: &[u8]) -> Result<(), Malformed> {
	walk(bytes, |_, _, _| Ok(false))
}

fn int32(value: u64) -> i64 {
	#[expect(
		clippy::cast_possible_truncation,
		clippy::cast_possible_wrap,
		reason = "protobuf int32 is the low 32 bits, sign-extended"
	)]
	let low = value as u32 as i32;
	i64::from(low)
}

fn int64(value: u64) -> i64 {
	#[expect(
		clippy::cast_possible_wrap,
		reason = "protobuf int64 is the varint's two's complement"
	)]
	let signed = value as i64;
	signed
}

/// `FormatId.itag`.
fn format_itag(bytes: &[u8]) -> Result<Option<i64>, Malformed> {
	let mut itag = None;
	walk(bytes, |number, wire, reader| {
		Ok(match (number, wire) {
			(1, 0) => {
				itag = Some(int32(reader.varint()?));
				true
			}
			_ => false,
		})
	})?;
	Ok(itag)
}

/// What `requestSummary` reports of the `VideoPlaybackAbrRequest` the player sent.
#[derive(Debug, Default, Clone)]
struct RequestSummary {
	player_time_ms: Option<String>,
	selected: Vec<Option<i64>>,
	audio: Vec<Option<i64>>,
	video: Vec<Option<i64>>,
	subtitles: Vec<Option<i64>>,
	buffered_ranges: usize,
	po_token: Option<Vec<u8>>,
	playback_cookie: bool,
}

fn decode_request(body: &[u8]) -> Result<RequestSummary, Malformed> {
	let mut summary = RequestSummary::default();
	let mut client_player_time: Option<Option<String>> = None;
	let mut media_start: Option<String> = None;

	walk(body, |number, wire, reader| {
		Ok(match (number, wire) {
			(1, 2) => {
				let mut time = None;
				walk(reader.length_delimited()?, |number, wire, reader| {
					Ok(match (number, wire) {
						(28, 0) => {
							time = Some(int64(reader.varint()?).to_string());
							true
						}
						_ => false,
					})
				})?;
				client_player_time = Some(time);
				true
			}
			(2, 2) => {
				summary
					.selected
					.push(format_itag(reader.length_delimited()?)?);
				true
			}
			(16, 2) => {
				summary.audio.push(format_itag(reader.length_delimited()?)?);
				true
			}
			(17, 2) => {
				summary.video.push(format_itag(reader.length_delimited()?)?);
				true
			}
			(18, 2) => {
				summary
					.subtitles
					.push(format_itag(reader.length_delimited()?)?);
				true
			}
			(3, 2) => {
				validate(reader.length_delimited()?)?;
				summary.buffered_ranges += 1;
				true
			}
			(4, 0) => {
				media_start = Some(reader.varint()?.to_string());
				true
			}
			(19, 2) => {
				walk(reader.length_delimited()?, |number, wire, reader| {
					Ok(match (number, wire) {
						(2, 2) => {
							summary.po_token = Some(reader.length_delimited()?.to_vec());
							true
						}
						(3, 2) => {
							summary.playback_cookie = !reader.length_delimited()?.is_empty();
							true
						}
						(1 | 5, 2) => {
							validate(reader.length_delimited()?)?;
							true
						}
						_ => false,
					})
				})?;
				true
			}
			(6 | 21 | 24 | 1000, 2) => {
				validate(reader.length_delimited()?)?;
				true
			}
			_ => false,
		})
	})?;

	// `clientAbrState?.playerTimeMs ?? mediaStartTimeMs`
	summary.player_time_ms = match client_player_time {
		Some(Some(time)) => Some(time),
		_ => media_start,
	};

	Ok(summary)
}

#[derive(Debug, Default, Clone)]
struct MediaHeader {
	itag: Option<i64>,
	seq: Option<i64>,
	is_init: Option<bool>,
	duration_ms: Option<String>,
	start_ms: Option<String>,
}

fn decode_media_header(bytes: &[u8]) -> Result<MediaHeader, Malformed> {
	let mut header = MediaHeader::default();
	let mut plain_itag = None;
	let mut format_itag_value: Option<Option<i64>> = None;

	walk(bytes, |number, wire, reader| {
		Ok(match (number, wire) {
			(3, 0) => {
				plain_itag = Some(int32(reader.varint()?));
				true
			}
			(8, 0) => {
				header.is_init = Some(reader.varint()? != 0);
				true
			}
			(9, 0) => {
				header.seq = Some(int32(reader.varint()?));
				true
			}
			(11, 0) => {
				header.start_ms = Some(int64(reader.varint()?).to_string());
				true
			}
			(12, 0) => {
				header.duration_ms = Some(int64(reader.varint()?).to_string());
				true
			}
			(13, 2) => {
				format_itag_value = Some(format_itag(reader.length_delimited()?)?);
				true
			}
			(15, 2) => {
				validate(reader.length_delimited()?)?;
				true
			}
			_ => false,
		})
	})?;

	// `formatId?.itag ?? itag`
	header.itag = format_itag_value.flatten().or(plain_itag);

	Ok(header)
}

fn decode_int32_field(bytes: &[u8], field: u32) -> Result<Option<i64>, Malformed> {
	let mut value = None;
	walk(bytes, |number, wire, reader| {
		Ok(if number == field && wire == 0 {
			value = Some(int32(reader.varint()?));
			true
		} else {
			false
		})
	})?;
	Ok(value)
}

fn decode_sabr_error(bytes: &[u8]) -> Result<(Option<String>, Option<i64>), Malformed> {
	let mut kind = None;
	let mut code = None;
	walk(bytes, |number, wire, reader| {
		Ok(match (number, wire) {
			(1, 2) => {
				kind = Some(String::from_utf8_lossy(reader.length_delimited()?).into_owned());
				true
			}
			(2, 0) => {
				code = Some(int32(reader.varint()?));
				true
			}
			_ => false,
		})
	})?;
	Ok((kind, code))
}

/// `/^sabr\.[a-z_]{1,64}$/`.
fn is_sabr_error_type(text: &str) -> bool {
	text.strip_prefix("sabr.").is_some_and(|rest| {
		(1..=64).contains(&rest.len())
			&& rest
				.bytes()
				.all(|byte| byte.is_ascii_lowercase() || byte == b'_')
	})
}

// ---------- UMP ----------

/// `umpVarIntLength`: how many bytes a UMP varint takes, from its first byte.
#[must_use]
pub fn ump_varint_length(first: u8) -> usize {
	match first {
		0..=127 => 1,
		128..=191 => 2,
		192..=223 => 3,
		224..=239 => 4,
		_ => 5,
	}
}

/// `readUmpVarInt`: one complete UMP varint.
#[must_use]
pub fn read_ump_varint(bytes: &[u8; 5]) -> u64 {
	let [b0, b1, b2, b3, b4] = bytes.map(u64::from);

	match ump_varint_length(bytes[0]) {
		1 => b0,
		2 => (b0 % 64) + b1 * 64,
		3 => (b0 % 32) + b1 * 32 + b2 * 8192,
		4 => (b0 % 16) + b1 * 16 + b2 * 4096 + b3 * 1_048_576,
		_ => b1 + b2 * 256 + b3 * 65_536 + b4 * 16_777_216,
	}
}

/// Keys the summary gains after it is created, in the order they were first set (`JSON.stringify`
/// keeps insertion order).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Extra {
	Req,
	SabrError,
	Nrp,
	Sps,
}

/// What the scanner saw, logged as JSON.
#[derive(Debug, Default)]
struct Summary {
	rn: Option<u64>,
	status: u16,
	bytes: u64,
	ms: u64,
	/// Part counts by type (types above 127 under `other`).
	parts: BTreeMap<u64, u64>,
	other_parts: u64,
	redirect: bool,
	media_headers: Vec<MediaHeader>,
	scanner_error: bool,
	truncated: bool,
	req: Option<RequestSummary>,
	sabr_error: Option<(String, Option<i64>)>,
	/// The last `NextRequestPolicy`'s backoff; [`Extra::Nrp`] says whether one came.
	nrp: Option<i64>,
	/// The last `StreamProtectionStatus`; [`Extra::Sps`] says whether one came.
	sps: Option<i64>,
	extras: Vec<Extra>,
}

fn json_string(text: &str) -> String {
	serde_json::Value::String(text.to_owned()).to_string()
}

impl MediaHeader {
	fn to_json(&self) -> String {
		let mut fields = Vec::new();

		if let Some(itag) = self.itag {
			fields.push(format!(r#""itag":{itag}"#));
		}

		if let Some(seq) = self.seq {
			fields.push(format!(r#""seq":{seq}"#));
		}

		if let Some(init) = self.is_init {
			fields.push(format!(r#""isInit":{init}"#));
		}

		if let Some(duration) = &self.duration_ms {
			fields.push(format!(r#""durationMs":{}"#, json_string(duration)));
		}

		if let Some(start) = &self.start_ms {
			fields.push(format!(r#""startMs":{}"#, json_string(start)));
		}

		format!("{{{}}}", fields.join(","))
	}
}

impl RequestSummary {
	fn to_json(&self) -> String {
		let mut fields = Vec::new();

		if let Some(time) = &self.player_time_ms {
			fields.push(format!(r#""playerTimeMs":{}"#, json_string(time)));
		}

		fields.push(format!(r#""selectedItags":{}"#, json_itags(&self.selected)));
		fields.push(format!(
			r#""preferredAudioItags":{}"#,
			json_itags(&self.audio)
		));
		fields.push(format!(
			r#""preferredVideoItags":{}"#,
			json_itags(&self.video)
		));
		fields.push(format!(
			r#""preferredSubtitleItags":{}"#,
			json_itags(&self.subtitles)
		));
		fields.push(format!(r#""bufferedRangeCount":{}"#, self.buffered_ranges));
		fields.push(format!(
			r#""hasPoToken":{}"#,
			self.po_token
				.as_ref()
				.is_some_and(|token| !token.is_empty())
		));
		fields.push(format!(r#""hasPlaybackCookie":{}"#, self.playback_cookie));

		format!("{{{}}}", fields.join(","))
	}
}

fn json_itags(itags: &[Option<i64>]) -> String {
	let items: Vec<String> = itags
		.iter()
		.map(|itag| itag.map_or_else(|| "null".to_owned(), |itag| itag.to_string()))
		.collect();
	format!("[{}]", items.join(","))
}

impl Summary {
	fn mark(&mut self, extra: Extra) {
		if !self.extras.contains(&extra) {
			self.extras.push(extra);
		}
	}

	fn part(&self, kind: u64) -> u64 {
		self.parts.get(&kind).copied().unwrap_or(0)
	}

	fn to_json(&self) -> String {
		let mut out = String::from("{");
		let rn = self
			.rn
			.map_or_else(|| "null".to_owned(), |rn| rn.to_string());
		let _ = write!(
			out,
			r#""rn":{rn},"status":{},"bytes":{},"ms":{},"parts":{{"#,
			self.status, self.bytes, self.ms
		);
		let mut parts: Vec<String> = self
			.parts
			.iter()
			.map(|(kind, count)| format!(r#""{kind}":{count}"#))
			.collect();

		if self.other_parts > 0 {
			parts.push(format!(r#""other":{}"#, self.other_parts));
		}

		out.push_str(&parts.join(","));
		let _ = write!(out, r#"}},"redirect":{},"mediaHeaders":["#, self.redirect);
		let headers: Vec<String> = self
			.media_headers
			.iter()
			.map(MediaHeader::to_json)
			.collect();
		out.push_str(&headers.join(","));
		let _ = write!(
			out,
			r#"],"scannerError":{},"truncated":{}"#,
			self.scanner_error, self.truncated
		);

		for extra in &self.extras {
			match extra {
				Extra::Req => {
					if let Some(req) = &self.req {
						let _ = write!(out, r#","req":{}"#, req.to_json());
					}
				}
				Extra::SabrError => {
					if let Some((kind, code)) = &self.sabr_error {
						let _ = write!(out, r#","sabrError":{{"type":{}"#, json_string(kind));

						if let Some(code) = code {
							let _ = write!(out, r#","code":{code}"#);
						}

						out.push('}');
					}
				}
				Extra::Nrp => match self.nrp {
					Some(backoff) => {
						let _ = write!(out, r#","nrp":{{"backoffTimeMs":{backoff}}}"#);
					}
					None => out.push_str(r#","nrp":{}"#),
				},
				Extra::Sps => {
					if let Some(sps) = self.sps {
						let _ = write!(out, r#","sps":{sps}"#);
					}
				}
			}
		}

		out.push('}');
		out
	}
}

/// What a finished scan asks of its caller.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Findings {
	/// The `[sabr] …` line to log, if the response looked wrong.
	pub log: Option<String>,
	/// The PO token googlevideo ignored, for Bun's `reportIgnoredToken`.
	pub ignored_token: Option<Vec<u8>>,
}

/// `SabrResponseScanner`: observes framing only; media and oversized control payloads are skipped
/// without being kept.
#[derive(Debug)]
pub struct SabrScanner {
	summary: Summary,
	started: Instant,
	header: [u8; 5],
	header_length: usize,
	kind: Option<u64>,
	remaining: u64,
	payload: Option<Vec<u8>>,
	failed: bool,
	finished: bool,
	protection_failed: bool,
}

impl SabrScanner {
	/// `observeSabr`: a scanner for a `POST` to `/videoplayback` (the original target), else `None`.
	#[must_use]
	pub fn observe(
		method: &http::Method,
		target: &Url,
		body: &[u8],
		status: u16,
		started: Instant,
	) -> Option<Self> {
		(*method == http::Method::POST && target.path() == "/videoplayback")
			.then(|| Self::new(request_number(target), status, body, started))
	}

	#[must_use]
	pub fn new(rn: Option<u64>, status: u16, body: &[u8], started: Instant) -> Self {
		let mut summary = Summary {
			rn,
			status,
			..Summary::default()
		};

		match decode_request(body) {
			Ok(req) => {
				summary.req = Some(req);
				summary.mark(Extra::Req);
			}
			Err(Malformed) => summary.scanner_error = true,
		}

		Self {
			summary,
			started,
			header: [0; 5],
			header_length: 0,
			kind: None,
			remaining: 0,
			payload: None,
			failed: false,
			finished: false,
			protection_failed: false,
		}
	}

	/// Watches one chunk of the response.
	pub fn push(&mut self, chunk: &[u8]) {
		self.summary.bytes += chunk.len() as u64;

		if self.failed {
			return;
		}

		if self.scan(chunk).is_err() {
			self.failed = true;
			self.payload = None;
			self.summary.scanner_error = true;
		}
	}

	fn scan(&mut self, chunk: &[u8]) -> Result<(), Malformed> {
		let mut offset = 0;

		while offset < chunk.len() {
			if self.remaining > 0 {
				let available = (chunk.len() - offset) as u64;
				let count = usize::try_from(self.remaining.min(available)).unwrap_or(usize::MAX);

				if let Some(payload) = &mut self.payload {
					payload.extend_from_slice(&chunk[offset..offset + count]);
				}

				self.remaining -= count as u64;
				offset += count;

				if self.remaining == 0 {
					self.complete_part()?;
				}
			} else {
				self.header[self.header_length] = chunk[offset];
				self.header_length += 1;
				offset += 1;

				if self.header_length == ump_varint_length(self.header[0]) {
					self.header_length = 0;
					let value = read_ump_varint(&self.header);
					self.accept_header(value)?;
				}
			}
		}

		Ok(())
	}

	fn accept_header(&mut self, value: u64) -> Result<(), Malformed> {
		let Some(kind) = self.kind else {
			self.kind = Some(value);
			return Ok(());
		};

		if kind <= 127 {
			*self.summary.parts.entry(kind).or_insert(0) += 1;
		} else {
			self.summary.other_parts += 1;
		}

		self.summary.redirect |= kind == 43;
		self.remaining = value;
		self.payload = (value <= 4096 && SMALL_PART_TYPES.contains(&kind))
			.then(|| Vec::with_capacity(usize::try_from(value).unwrap_or(0)));

		if value == 0 {
			self.complete_part()?;
		}

		Ok(())
	}

	fn complete_part(&mut self) -> Result<(), Malformed> {
		let kind = self.kind.take();
		let payload = self.payload.take();

		let (Some(payload), Some(kind)) = (payload, kind) else {
			return Ok(());
		};

		match kind {
			20 => {
				let header = decode_media_header(&payload)?;

				if self.summary.media_headers.len() < 20 {
					self.summary.media_headers.push(header);
				}
			}
			35 => {
				self.summary.nrp = decode_int32_field(&payload, 4)?;
				self.summary.mark(Extra::Nrp);
			}
			43 => {
				validate(&payload)?;
				self.summary.redirect = true;
			}
			44 => {
				let (kind, code) = decode_sabr_error(&payload)?;
				let kind = kind.unwrap_or_default();
				let kind = if is_sabr_error_type(&kind) {
					kind
				} else {
					"unknown".to_owned()
				};
				self.summary.sabr_error = Some((kind, code));
				self.summary.mark(Extra::SabrError);
			}
			46 | 57 => validate(&payload)?,
			58 => {
				let status = decode_int32_field(&payload, 1)?;
				self.summary.sps = status;
				self.summary.mark(Extra::Sps);
				self.protection_failed |= status != Some(1);
			}
			_ => {}
		}

		Ok(())
	}

	/// `isIgnoredTokenResponse`.
	fn ignored_token(&self) -> bool {
		let summary = &self.summary;
		let Some(req) = &summary.req else {
			return false;
		};

		summary.status < 400
			&& !summary.scanner_error
			&& !summary.truncated
			&& summary.nrp.unwrap_or(0) == 0
			&& summary.part(21) == 0
			&& summary.sps == Some(2)
			&& req.po_token.as_ref().is_some_and(|token| !token.is_empty())
			&& req
				.player_time_ms
				.as_deref()
				.and_then(|time| time.parse::<f64>().ok())
				.is_some_and(|time| time >= 55_000.0)
			&& [43, 44, 46, 57].iter().all(|kind| summary.part(*kind) == 0)
	}

	/// Ends the scan once; later calls find nothing.
	pub fn finish(&mut self) -> Findings {
		if self.finished {
			return Findings::default();
		}

		self.finished = true;
		self.summary.ms = super::rounded_ms(self.started.elapsed());
		self.summary.truncated =
			self.header_length > 0 || self.kind.is_some() || self.remaining > 0;

		let ignored_token = self
			.ignored_token()
			.then(|| {
				self.summary
					.req
					.as_ref()
					.and_then(|req| req.po_token.clone())
			})
			.flatten();
		let summary = &self.summary;
		let log = (summary.part(21) == 0
			|| summary.status >= 400
			|| summary.part(44) > 0
			|| summary.part(46) > 0
			|| self.protection_failed
			|| summary.bytes > 15_000_000
			|| summary.scanner_error)
			.then(|| format!("[sabr] {}", summary.to_json()));

		Findings { log, ignored_token }
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn varint(mut value: u64) -> Vec<u8> {
		let mut out = Vec::new();

		loop {
			let byte = (value & 0x7f) as u8;
			value >>= 7;

			if value == 0 {
				out.push(byte);
				return out;
			}

			out.push(byte | 0x80);
		}
	}

	fn field_varint(number: u32, value: u64) -> Vec<u8> {
		let mut out = varint(u64::from(number) << 3);
		out.extend(varint(value));
		out
	}

	fn field_bytes(number: u32, bytes: &[u8]) -> Vec<u8> {
		let mut out = varint(u64::from(number) << 3 | 2);
		out.extend(varint(bytes.len() as u64));
		out.extend_from_slice(bytes);
		out
	}

	fn part(kind: u8, payload: &[u8]) -> Vec<u8> {
		let mut out = vec![kind, u8::try_from(payload.len()).unwrap_or(0)];
		out.extend_from_slice(payload);
		out
	}

	fn json(log: Option<&str>) -> serde_json::Value {
		let text = log.unwrap_or_else(|| panic!("no log line"));
		serde_json::from_str(text.strip_prefix("[sabr] ").unwrap_or(text))
			.unwrap_or_else(|e| panic!("{e}: {text}"))
	}

	#[test]
	fn reads_ump_varints_as_googlevideo_does() {
		assert_eq!(read_ump_varint(&[5, 0, 0, 0, 0]), 5);
		assert_eq!(read_ump_varint(&[0x81, 2, 0, 0, 0]), 1 + 2 * 64);
		assert_eq!(read_ump_varint(&[0xc1, 1, 1, 0, 0]), 1 + 32 + 8192);
		assert_eq!(read_ump_varint(&[0xf0, 1, 0, 0, 1]), 1 + 16_777_216);
		assert_eq!(ump_varint_length(0xef), 4);
		assert_eq!(ump_varint_length(0xf0), 5);
	}

	// The cases of `proxy.spec.ts`'s "passes SABR_ERROR bytes through unchanged even if decoding fails".
	#[test]
	fn logs_a_sabr_error_split_across_chunks() {
		for malformed in [false, true] {
			let encoded = if malformed {
				vec![255]
			} else {
				let mut error = field_bytes(1, b"sabr.malformed_config");
				error.extend(field_varint(2, 2));
				error
			};
			let payload = part(44, &encoded);
			let url = Url::parse("https://rr1.googlevideo.com/videoplayback?rn=9&pot=secret")
				.unwrap_or_else(|e| panic!("{e}"));
			let mut scanner =
				SabrScanner::observe(&http::Method::POST, &url, &[], 200, Instant::now())
					.unwrap_or_else(|| panic!("a POST to /videoplayback is scanned"));

			scanner.push(&payload[..1]);
			scanner.push(&payload[1..5.min(payload.len())]);
			scanner.push(&payload[5.min(payload.len())..]);
			let findings = scanner.finish();
			let line = json(findings.log.as_deref());

			assert_eq!(line["rn"], 9);
			assert_eq!(line["status"], 200);
			assert_eq!(line["bytes"], payload.len());
			assert_eq!(line["parts"]["44"], 1);
			assert_eq!(line["scannerError"], malformed);
			assert!(!findings.log.unwrap_or_default().contains("secret"));
			assert_eq!(scanner.finish(), Findings::default(), "finishes once");
		}
	}

	#[test]
	fn a_healthy_media_response_logs_nothing() {
		let mut header = field_varint(3, 137);
		header.extend(field_varint(9, 4));
		let mut body = part(20, &header);
		body.extend(part(21, &[1, 2, 3]));
		body.extend(part(58, &field_varint(1, 1)));
		let mut scanner = SabrScanner::new(Some(1), 200, &[], Instant::now());
		scanner.push(&body);

		assert_eq!(scanner.finish(), Findings::default());
	}

	#[test]
	fn summarizes_the_request_and_reports_an_ignored_token() {
		let mut abr_state = Vec::new();
		abr_state.extend(field_varint(28, 60_000));
		let mut context = field_bytes(2, b"minted-token");
		context.extend(field_bytes(3, b"cookie"));
		let mut format = field_varint(1, 251);
		format.extend(field_varint(2, 7));
		let mut request = field_bytes(1, &abr_state);
		request.extend(field_bytes(2, &format));
		request.extend(field_bytes(16, &format));
		request.extend(field_bytes(3, &field_varint(1, 0)));
		request.extend(field_bytes(19, &context));

		let mut scanner = SabrScanner::new(Some(4), 200, &request, Instant::now());
		// No media part, protection status 2: the token was ignored
		scanner.push(&part(58, &field_varint(1, 2)));
		let findings = scanner.finish();
		let line = json(findings.log.as_deref());

		assert_eq!(
			findings.ignored_token.as_deref(),
			Some(&b"minted-token"[..])
		);
		assert_eq!(line["req"]["playerTimeMs"], "60000");
		assert_eq!(line["req"]["selectedItags"], serde_json::json!([251]));
		assert_eq!(line["req"]["preferredAudioItags"], serde_json::json!([251]));
		assert_eq!(line["req"]["bufferedRangeCount"], 1);
		assert_eq!(line["req"]["hasPoToken"], true);
		assert_eq!(line["req"]["hasPlaybackCookie"], true);
		assert_eq!(line["sps"], 2);
		assert!(!findings.log.unwrap_or_default().contains("minted-token"));
	}

	#[test]
	fn keeps_the_summary_key_order() {
		let mut scanner = SabrScanner::new(None, 503, &[], Instant::now());
		scanner.push(&part(58, &field_varint(1, 3)));
		scanner.push(&part(35, &field_varint(4, 500)));
		scanner.push(&[200, 1]);
		let log = scanner.finish().log.unwrap_or_default();

		assert!(
			log.starts_with(r#"[sabr] {"rn":null,"status":503,"bytes":11,"ms":"#),
			"{log}"
		);
		assert!(
			log.ends_with(
				r#""parts":{"35":1,"58":1},"redirect":false,"mediaHeaders":[],"scannerError":false,"truncated":true,"req":{"selectedItags":[],"preferredAudioItags":[],"preferredVideoItags":[],"preferredSubtitleItags":[],"bufferedRangeCount":0,"hasPoToken":false,"hasPlaybackCookie":false},"sps":3,"nrp":{"backoffTimeMs":500}}"#
			),
			"{log}"
		);
	}

	#[test]
	fn other_part_types_and_malformed_requests() {
		let mut scanner = SabrScanner::new(None, 200, &[0x0a, 0x05], Instant::now());
		scanner.push(&[0x80, 0x02, 0]);
		let line = json(scanner.finish().log.as_deref());

		assert_eq!(line["scannerError"], true);
		assert_eq!(line["parts"]["other"], 1);
		assert!(line.get("req").is_none());
	}
}
