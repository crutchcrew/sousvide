//! The YouTube files of a Google Takeout: `features/import/server/takeout.ts`, `json-array.ts` and
//! `lib/takeout-content.ts`. Pure: no I/O but the stream they read, and a malformed row is skipped
//! and counted rather than failing the import.

use std::sync::atomic::{AtomicBool, Ordering};

use super::csv::CsvTable;
use super::date;
use super::error::ImportError;
use super::json::{self, Value};
use crate::api::params::{is_channel_id, is_video_id};
use crate::js;

#[derive(Debug, Clone, PartialEq)]
pub struct Subscription {
	pub channel_id: String,
	pub title: String,
}

/// A built-in playlist a Takeout file maps onto.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SystemKind {
	WatchLater,
	Liked,
	History,
}

impl SystemKind {
	/// `systemPlaylistId`'s prefix.
	#[must_use]
	pub fn prefix(self) -> &'static str {
		match self {
			Self::WatchLater => "WL",
			Self::Liked => "LL",
			Self::History => "HL",
		}
	}

	/// `systemPlaylistTitle`.
	#[must_use]
	pub fn title(self) -> &'static str {
		match self {
			Self::WatchLater => "Watch later",
			Self::Liked => "Liked videos",
			Self::History => "History",
		}
	}
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlaylistVideo {
	pub video_id: String,
	/// Milliseconds, as JavaScript holds them: not always whole (a `FreeTube` `timeAdded` of `1.5`).
	pub added_at: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Playlist {
	pub title: String,
	/// The built-in playlist the file maps onto; `None` for the user's own playlists.
	pub kind: Option<SystemKind>,
	pub videos: Vec<PlaylistVideo>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HistoryEntry {
	pub video_id: String,
	pub watched_at: f64,
	/// `None` when the takeout has no real title, e.g. for videos deleted since they were watched.
	pub title: Option<String>,
	pub channel_id: Option<String>,
	pub channel_title: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Parsed<T> {
	pub items: Vec<T>,
	/// Rows that were present but unusable (bad id, missing timestamp, ads, removed videos…).
	pub skipped: usize,
}

impl<T> Default for Parsed<T> {
	fn default() -> Self {
		Self {
			items: Vec::new(),
			skipped: 0,
		}
	}
}

/// `/^UC[\w-]{22}$/u`
fn is_channel_id_shape(value: &str) -> bool {
	is_channel_id(value)
}

/// `/^https?:\/\/(?:www\.)?youtube\.com\/channel\//u`
fn is_channel_url(url: &str) -> bool {
	let rest = url
		.strip_prefix("https://")
		.or_else(|| url.strip_prefix("http://"));
	let Some(rest) = rest else {
		return false;
	};
	let rest = rest.strip_prefix("www.").unwrap_or(rest);

	rest.starts_with("youtube.com/channel/")
}

/// `/^\d{4}-\d{2}-\d{2}[T ]\d{2}:/u`
fn is_timestamp(value: &str) -> bool {
	let b = value.as_bytes();
	let digits = |range: std::ops::Range<usize>| b[range].iter().all(u8::is_ascii_digit);

	b.len() >= 14
		&& digits(0..4)
		&& b[4] == b'-'
		&& digits(5..7)
		&& b[7] == b'-'
		&& digits(8..10)
		&& (b[10] == b'T' || b[10] == b' ')
		&& digits(11..13)
		&& b[13] == b':'
}

/// `isSubscriptionRow`: a channel id, then that same channel's URL.
#[must_use]
pub fn is_subscription_row(cells: &[&str]) -> bool {
	let id = cells.first().copied().unwrap_or("");
	let url = cells.get(1).copied().unwrap_or("");

	is_channel_id_shape(id) && is_channel_url(url) && url.ends_with(&format!("/channel/{id}"))
}

/// `isPlaylistRow`: a video id and when it was added, and nothing else.
#[must_use]
pub fn is_playlist_row(cells: &[&str]) -> bool {
	cells.len() == 2 && is_video_id(cells[0]) && is_timestamp(cells[1])
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TakeoutKind {
	Subscriptions,
	Playlist,
	History,
}

/// After `"titleUrl"\s*:\s*"` at `at`: where the value starts, or `None`.
fn title_url_value(text: &str, at: usize) -> Option<usize> {
	let rest = &text[at + "\"titleUrl\"".len()..];
	let rest_trimmed = rest.trim_start_matches(js::is_js_whitespace);
	let rest_trimmed = rest_trimmed.strip_prefix(':')?;
	let rest_trimmed = rest_trimmed.trim_start_matches(js::is_js_whitespace);
	let rest_trimmed = rest_trimmed.strip_prefix('"')?;

	Some(text.len() - rest_trimmed.len())
}

/// `takeoutKind`: what a Takeout file is, from the start of its text.
#[must_use]
pub fn takeout_kind(head: &str) -> Option<TakeoutKind> {
	let text = head.strip_prefix('\u{feff}').unwrap_or(head);
	let text = text.trim_start_matches(js::is_js_whitespace);

	if text.starts_with('[') {
		let mut watches = 0;
		let mut searches = 0;

		for (at, _) in text.match_indices("\"titleUrl\"") {
			let Some(value) = title_url_value(text, at) else {
				continue;
			};
			let value = &text[value..];

			let link = value
				.strip_prefix("https://")
				.or_else(|| value.strip_prefix("http://"));
			if let Some(link) = link
				&& link
					.strip_prefix("www.")
					.unwrap_or(link)
					.starts_with("youtube.com/watch?")
			{
				watches += 1;
			}

			let span = value.split('"').next().unwrap_or("");
			if span.contains("/results?") {
				searches += 1;
			}
		}

		return (watches > searches && text.contains("\"time\"")).then_some(TakeoutKind::History);
	}

	let second = split_lines(text).nth(1).unwrap_or("");
	let cells: Vec<&str> = second.split(',').map(js::trim).collect();

	if is_subscription_row(&cells) {
		return Some(TakeoutKind::Subscriptions);
	}

	is_playlist_row(&cells).then_some(TakeoutKind::Playlist)
}

/// `text.split(/\r?\n/u)`.
fn split_lines(text: &str) -> impl Iterator<Item = &str> {
	text.split('\n')
		.map(|line| line.strip_suffix('\r').unwrap_or(line))
}

/// `parseSubscriptions`: `subscriptions/subscriptions.csv`, `Channel ID,Channel URL,Channel title`.
pub fn parse_subscriptions(csv: &str) -> Result<Parsed<Subscription>, ImportError> {
	let table = CsvTable::parse(csv)?;
	let names = table
		.columns_of(
			&["channel id", "channel url", "channel title"],
			is_subscription_row,
		)
		.ok_or_else(|| ImportError::format("Not a subscriptions file: no “Channel ID” column"))?;
	let id_column = names.first().map_or("", String::as_str);
	let title_column = names.get(2).map_or("", String::as_str);
	let mut items = Vec::new();

	for index in 0..table.len() {
		let Some(channel_id) = table.cell(index, id_column) else {
			continue;
		};

		if !is_channel_id(channel_id) {
			continue;
		}

		let title = table
			.cell(index, title_column)
			.filter(|title| !title.is_empty())
			.unwrap_or(channel_id);

		items.push(Subscription {
			channel_id: channel_id.to_owned(),
			title: title.to_owned(),
		});
	}

	let skipped = table.len() - items.len();

	Ok(Parsed { items, skipped })
}

/// `parsePlaylist`: one `playlists/<title>-videos.csv`. `None` for `playlists.csv`, the index.
pub fn parse_playlist(
	file_name: &str,
	csv: &str,
	now: f64,
) -> Result<Option<(Playlist, usize)>, ImportError> {
	let table = CsvTable::parse(csv)?;
	let has = |name: &str| table.columns.iter().any(|column| column == name);

	if !has("video id") && has("playlist id") {
		return Ok(None);
	}

	let names = table
		.columns_of(
			&["video id", "playlist video creation timestamp"],
			is_playlist_row,
		)
		.ok_or_else(|| {
			ImportError::format(format!(
				"“{file_name}” is not a playlist file: no “Video ID” column"
			))
		})?;
	let id_column = names.first().map_or("", String::as_str);
	let added_column = names.get(1).map(String::as_str);
	let title = playlist_title(file_name);
	let kind = match title.to_lowercase().as_str() {
		"watch later" => Some(SystemKind::WatchLater),
		"liked videos" => Some(SystemKind::Liked),
		_ => None,
	};

	// A `Map`: a repeated id keeps its first place and its last time.
	let mut videos: Vec<PlaylistVideo> = Vec::new();
	let mut positions: std::collections::HashMap<String, usize> = std::collections::HashMap::new();

	for index in 0..table.len() {
		let Some(video_id) = table.cell(index, id_column) else {
			continue;
		};

		if video_id.is_empty() || !is_video_id(video_id) {
			continue;
		}

		let added = added_column
			.and_then(|column| table.cell(index, column))
			.unwrap_or("");
		let added_at = date::parse(added).unwrap_or(now);

		if let Some(&position) = positions.get(video_id) {
			videos[position].added_at = added_at;
		} else {
			positions.insert(video_id.to_owned(), videos.len());
			videos.push(PlaylistVideo {
				video_id: video_id.to_owned(),
				added_at,
			});
		}
	}

	let skipped = table.len() - videos.len();

	Ok(Some((
		Playlist {
			title,
			kind,
			videos,
		},
		skipped,
	)))
}

/// `playlistTitle`: `Watch later-videos.csv` / `Watch later videos.csv` → `Watch later`.
#[must_use]
pub fn playlist_title(file_name: &str) -> String {
	let last = file_name.rsplit(['/', '\\']).next().unwrap_or(file_name);
	let base = strip_suffix_ascii_ci(last, ".csv").unwrap_or(last);

	// `/[-\s]videos$/i`
	let cut = strip_suffix_ascii_ci(base, "videos").and_then(|rest| {
		let separator = rest.chars().next_back()?;
		(separator == '-' || js::is_js_whitespace(separator))
			.then(|| &rest[..rest.len() - separator.len_utf8()])
	});

	let title = js::trim(cut.unwrap_or(base));

	if title.is_empty() {
		base.to_owned()
	} else {
		title.to_owned()
	}
}

fn strip_suffix_ascii_ci<'a>(text: &'a str, suffix: &str) -> Option<&'a str> {
	let at = text.len().checked_sub(suffix.len())?;

	(text.is_char_boundary(at) && text[at..].eq_ignore_ascii_case(suffix)).then(|| &text[..at])
}

/// What Takeout puts before a watched video's title in English.
const WATCHED: &str = "Watched ";

/// A source of bytes read a chunk at a time: the upload on disk, or an entry being inflated.
pub trait Chunks {
	/// The next chunk; `None` at the end.
	fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, ImportError>;
}

#[derive(Debug, PartialEq)]
enum Phase {
	Start,
	Array,
	Done,
}

/// `jsonArrayElements`: the top-level array's elements, one at a time. Works on the UTF-8 bytes:
/// every byte the scanner looks at is ASCII, and a malformed sequence never swallows an ASCII byte,
/// so decoding element by element reads what decoding the whole stream would.
#[expect(
	clippy::struct_excessive_bools,
	reason = "the scanner's state, as `jsonArrayElements` keeps it"
)]
struct ArrayScanner {
	phase: Phase,
	carried: Vec<u8>,
	in_element: bool,
	last_was_comma: bool,
	in_string: bool,
	escaped: bool,
	depth: i64,
	first: bool,
	head: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ArrayError {
	NotAnArray,
	InvalidJson,
}

fn is_ws(byte: u8) -> bool {
	matches!(byte, b' ' | b'\t' | b'\n' | b'\r')
}

impl ArrayScanner {
	fn new() -> Self {
		Self {
			phase: Phase::Start,
			carried: Vec::new(),
			in_element: false,
			last_was_comma: false,
			in_string: false,
			escaped: false,
			depth: 0,
			first: true,
			head: Vec::new(),
		}
	}

	fn end_element(
		&mut self,
		out: &mut Vec<Value>,
		chunk: &[u8],
		start: usize,
		end: usize,
	) -> Result<(), ArrayError> {
		if !self.in_element {
			return Ok(());
		}

		self.carried.extend_from_slice(&chunk[start..end]);
		let whole = std::mem::take(&mut self.carried);
		self.in_element = false;
		let value = json::parse(&String::from_utf8_lossy(&whole)).ok_or(ArrayError::InvalidJson)?;
		out.push(value);

		Ok(())
	}

	/// The elements that end inside `chunk`; an element that runs past it is carried on.
	fn scan(&mut self, chunk: &[u8], last: bool, out: &mut Vec<Value>) -> Result<(), ArrayError> {
		// `TextDecoder` drops a BOM at the start of the stream, which may come split over chunks.
		let head;
		let chunk = if self.first {
			self.head.extend_from_slice(chunk);
			if self.head.len() < 3 && !last {
				return Ok(());
			}
			self.first = false;
			head = std::mem::take(&mut self.head);
			head.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&head)
		} else {
			chunk
		};

		let mut start = 0;

		for (i, &byte) in chunk.iter().enumerate() {
			match self.phase {
				Phase::Start => {
					if is_ws(byte) {
						continue;
					}
					if byte != b'[' {
						return Err(if byte == b'{' {
							ArrayError::NotAnArray
						} else {
							ArrayError::InvalidJson
						});
					}
					self.phase = Phase::Array;
				}
				Phase::Done => {
					if !is_ws(byte) {
						return Err(ArrayError::InvalidJson);
					}
				}
				Phase::Array if self.in_string => {
					if self.escaped {
						self.escaped = false;
					} else if byte == b'\\' {
						self.escaped = true;
					} else if byte == b'"' {
						self.in_string = false;
					}
				}
				Phase::Array => {
					if self.depth == 0 && byte == b',' {
						if self.last_was_comma || !self.in_element {
							return Err(ArrayError::InvalidJson);
						}
						self.end_element(out, chunk, start, i)?;
						self.last_was_comma = true;
					} else if self.depth == 0 && byte == b']' {
						if self.last_was_comma {
							return Err(ArrayError::InvalidJson);
						}
						self.end_element(out, chunk, start, i)?;
						self.phase = Phase::Done;
					} else if !is_ws(byte) {
						if !self.in_element {
							self.in_element = true;
							start = i;
						}
						self.last_was_comma = false;

						match byte {
							b'"' => self.in_string = true,
							b'[' | b'{' => self.depth += 1,
							b']' | b'}' => self.depth -= 1,
							_ => {}
						}
					}
				}
			}
		}

		if self.in_element {
			self.carried.extend_from_slice(&chunk[start..]);
		}

		Ok(())
	}
}

/// `parseWatchHistory`: `history/watch-history.json`. Only YouTube (not YouTube Music) watches of
/// videos that still have a link are kept. `cancel` is read between entries, where the TS reads
/// its abort signal.
pub fn parse_watch_history(
	source: &mut dyn Chunks,
	cancel: &AtomicBool,
) -> Result<Parsed<HistoryEntry>, ImportError> {
	let mut scanner = ArrayScanner::new();
	let mut items: Vec<HistoryEntry> = Vec::new();
	let mut total = 0_usize;
	let mut prefix: Option<String> = None;
	let mut elements = Vec::new();

	let fail = |error: ArrayError| {
		ImportError::format(match error {
			ArrayError::NotAnArray => "Not a watch history file: expected a list of entries",
			ArrayError::InvalidJson => {
				"Not valid JSON. Export watch history in the JSON format, not HTML"
			}
		})
	};

	loop {
		if cancel.load(Ordering::Relaxed) {
			return Err(ImportError::Aborted);
		}

		let Some(chunk) = source.next_chunk()? else {
			scanner.scan(&[], true, &mut elements).map_err(fail)?;
			break;
		};

		// The TS scans a whole chunk before it yields that chunk's elements.
		scanner.scan(&chunk, false, &mut elements).map_err(fail)?;

		for entry in elements.drain(..) {
			if cancel.load(Ordering::Relaxed) {
				return Err(ImportError::Aborted);
			}

			total += 1;

			if let Value::Object(object) = &entry
				&& let Some((item, words)) = parse_history_entry(object)
			{
				items.push(item);
				if prefix.is_none() {
					prefix = words;
				}
			}
		}
	}

	if scanner.phase != Phase::Done {
		return Err(fail(ArrayError::InvalidJson));
	}

	for item in &mut items {
		let Some(title) = &item.title else {
			continue;
		};
		let cut = if title.starts_with(WATCHED) {
			WATCHED
		} else {
			prefix.as_deref().unwrap_or(WATCHED)
		};

		if let Some(rest) = title.strip_prefix(cut) {
			item.title = (!rest.is_empty()).then(|| rest.to_owned());
		}
	}

	let skipped = total - items.len();

	Ok(Parsed { items, skipped })
}

/// `parseHistoryEntry`: the entry, its title still as Takeout wrote it, and the words to cut from
/// every title when this video is gone since.
fn parse_history_entry(entry: &json::Object) -> Option<(HistoryEntry, Option<String>)> {
	if entry.get("header") != Some(&Value::String("YouTube".to_owned())) {
		return None;
	}

	let (Some(Value::String(url)), Some(Value::String(time))) =
		(entry.get("titleUrl"), entry.get("time"))
	else {
		return None;
	};

	let video_id = watch_url_video_id(url)?;
	let watched_at = date::parse(time)?;
	let title = match entry.get("title") {
		Some(Value::String(title)) => title.as_str(),
		_ => "",
	};
	let gone = is_gone(title, url);

	// `type({ 'name?': 'unknown', 'url?': 'unknown' }).array()`: every item an object (arrays
	// pass), or no channel at all.
	let channel = match entry.get("subtitles") {
		Some(Value::Array(items))
			if items
				.iter()
				.all(|item| matches!(item, Value::Object(_) | Value::Array(_))) =>
		{
			items.first()
		}
		_ => None,
	};
	let channel = match channel {
		Some(Value::Object(object)) => Some(object),
		_ => None,
	};

	let channel_id = match channel.and_then(|channel| channel.get("url")) {
		Some(Value::String(url)) => channel_path_id(url),
		_ => None,
	};
	let channel_title = match channel.and_then(|channel| channel.get("name")) {
		Some(Value::String(name)) => Some(name.clone()),
		_ => None,
	};

	Some((
		HistoryEntry {
			video_id,
			watched_at,
			title: (!title.is_empty() && !gone).then(|| title.to_owned()),
			channel_id: channel_id.filter(|id| is_channel_id(id)),
			channel_title,
		},
		if gone { words_before(title, url) } else { None },
	))
}

/// `/\/channel\/([\w-]+)/.exec(url)?.[1]`
fn channel_path_id(url: &str) -> Option<String> {
	let is_word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';

	url.match_indices("/channel/").find_map(|(at, needle)| {
		let rest = &url[at + needle.len()..];
		let end = rest.find(|c: char| !is_word(c)).unwrap_or(rest.len());
		(end > 0).then(|| rest[..end].to_owned())
	})
}

fn is_gone(title: &str, url: &str) -> bool {
	if title.starts_with(WATCHED) {
		title.len() == WATCHED.len() + url.len() && title.ends_with(url)
	} else {
		title.ends_with(url)
	}
}

fn words_before(title: &str, url: &str) -> Option<String> {
	if title.starts_with(WATCHED) {
		return None;
	}

	let words = &title[..title.len() - url.len()];

	(!words.is_empty()).then(|| words.to_owned())
}

/// `watchUrlVideoId`: the `v` of a `youtube.com/watch` URL.
fn watch_url_video_id(url: &str) -> Option<String> {
	let url = url::Url::parse(url).ok()?;
	let host = url.host_str()?;

	if host != "www.youtube.com" && host != "youtube.com" {
		return None;
	}

	let id = search_param(&url, "v")?;

	(!id.is_empty() && is_video_id(&id)).then_some(id)
}

/// `url.searchParams.get(name)`.
#[must_use]
pub fn search_param(url: &url::Url, name: &str) -> Option<String> {
	url.query_pairs()
		.find(|(key, _)| key == name)
		.map(|(_, value)| value.into_owned())
}

#[cfg(test)]
mod tests {
	use super::*;

	struct Bytes(Vec<Vec<u8>>);

	impl Chunks for Bytes {
		fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, ImportError> {
			Ok((!self.0.is_empty()).then(|| self.0.remove(0)))
		}
	}

	fn history(chunks: &[&str]) -> Result<Parsed<HistoryEntry>, ImportError> {
		let mut source = Bytes(chunks.iter().map(|c| c.as_bytes().to_vec()).collect());
		parse_watch_history(&mut source, &AtomicBool::new(false))
	}

	#[test]
	fn reads_the_history_across_chunks() {
		let parsed = history(&[
			"\u{feff}[{\"header\":\"YouTube\",\"title\":\"Watched A\",\"titleUrl\":\"https://www.youtube.com/watch?v=dQw4w9WgXcQ\",\"subtitles\":[{\"name\":\"C\",\"url\":\"https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw\"}],\"time\":\"2026-10-01T10:00:00.000Z\"},",
			"{\"header\":\"YouTube Music\"}, [1]]  ",
		])
		.unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(parsed.skipped, 2);
		assert_eq!(parsed.items[0].title.as_deref(), Some("A"));
		assert_eq!(parsed.items[0].channel_title.as_deref(), Some("C"));
		assert_eq!(
			parsed.items[0].channel_id.as_deref(),
			Some("UCuAXFkgsw1L7xaCfnd5JJOw")
		);
		assert!(
			matches!(history(&["{}"]), Err(ImportError::Format { message, .. }) if message.starts_with("Not a watch"))
		);
		assert!(
			matches!(history(&["[1,]"]), Err(ImportError::Format { message, .. }) if message.starts_with("Not valid"))
		);
		assert!(matches!(
			history(&["[1] x"]),
			Err(ImportError::Format { .. })
		));
		assert!(matches!(history(&["[1"]), Err(ImportError::Format { .. })));
	}

	#[test]
	fn names_playlists_like_the_ts() {
		assert_eq!(
			playlist_title("playlists/Watch later-videos.csv"),
			"Watch later"
		);
		assert_eq!(playlist_title("a\\Mix VIDEOS.CSV"), "Mix");
		assert_eq!(playlist_title("-videos.csv"), "-videos");
		assert_eq!(playlist_title("x.csv.csv"), "x.csv");
	}

	#[test]
	fn knows_takeout_files_by_their_start() {
		assert_eq!(
			takeout_kind(
				"Channel Id,Url\nUCuAXFkgsw1L7xaCfnd5JJOw,http://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw,T"
			),
			Some(TakeoutKind::Subscriptions)
		);
		assert_eq!(
			takeout_kind("a,b\r\ndQw4w9WgXcQ , 2024-01-01 10:00:00 UTC"),
			Some(TakeoutKind::Playlist)
		);
		assert_eq!(
			takeout_kind(" [{\"titleUrl\" : \"https://youtube.com/watch?v=x\",\"time\":1}]"),
			Some(TakeoutKind::History)
		);
		assert_eq!(
			takeout_kind("[{\"titleUrl\":\"https://www.youtube.com/results?q\",\"time\":1}]"),
			None
		);
	}
}
