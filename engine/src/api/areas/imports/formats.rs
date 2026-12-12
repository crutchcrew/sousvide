//! Other apps' exports: `formats/{detect,common,invidious,freetube,newpipe,opml}.ts`. The format is
//! recognized from the content alone, never the file's name or type.

use std::collections::HashMap;
use std::io::Write as _;
use std::os::unix::fs::OpenOptionsExt as _;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use super::date;
use super::error::{FormatKind, ImportError};
use super::json::{self, Value};
use super::takeout::{HistoryEntry, Parsed, Playlist, PlaylistVideo, Subscription, search_param};
use super::text;
use super::upload_db::{Failure, Limits, Table, UploadedDatabase};
use super::xml::{self, Element};
use super::zip::extract_newpipe_database;
use crate::api::params::is_channel_id;
use crate::js;

const SUPPORTED: &str = "Unsupported export. Supported formats: Invidious JSON, NewPipe JSON or database ZIP, FreeTube profiles/playlists/history DB, and OPML.";

/// `ParsedExport`: what an upload holds, by kind.
#[derive(Debug, Clone, PartialEq)]
pub struct ParsedExport {
	pub format: &'static str,
	pub subscriptions: Parsed<Subscription>,
	pub playlists: Parsed<Playlist>,
	pub history: Parsed<HistoryEntry>,
}

impl ParsedExport {
	/// `emptyExport`.
	#[must_use]
	pub fn empty(format: &'static str) -> Self {
		Self {
			format,
			subscriptions: Parsed::default(),
			playlists: Parsed::default(),
			history: Parsed::default(),
		}
	}
}

/// A field a parser reads: a JSON value, a database cell or an XML attribute, as `ExportField`.
#[derive(Debug, Clone, Copy)]
pub enum Field<'a> {
	Missing,
	Json(&'a Value),
	Cell(&'a Cell),
}

/// A `NewPipe` database cell, as `bun:sqlite` hands it over.
#[derive(Debug, Clone, PartialEq)]
pub enum Cell {
	Null,
	/// INTEGER and REAL: a JavaScript number.
	Number(f64),
	Text(String),
	Blob,
}

impl<'a> Field<'a> {
	fn json(value: Option<&'a Value>) -> Self {
		value.map_or(Self::Missing, Self::Json)
	}

	/// `text(value)`: the string, or `''`.
	fn text(self) -> &'a str {
		match self {
			Self::Json(Value::String(text)) | Self::Cell(Cell::Text(text)) => text,
			_ => "",
		}
	}

	fn number(self) -> Option<f64> {
		match self {
			Self::Json(Value::Number(n)) | Self::Cell(Cell::Number(n)) => Some(*n),
			_ => None,
		}
	}

	/// `value === 0`.
	fn is_zero(self) -> bool {
		self.number() == Some(0.0)
	}
}

/// `timestamp(value)`: a number as it is, a string through `Date.parse`; within the time range.
fn timestamp(value: Field<'_>) -> Option<f64> {
	let time = value
		.number()
		.or_else(|| date::parse(value.text()))
		.unwrap_or(f64::NAN);

	(time.is_finite() && (0.0..=8.64e15).contains(&time)).then_some(time)
}

/// `channelId(value)`: `/^UC[A-Za-z0-9_-]{22}$/u`.
fn channel_id(value: &str) -> Option<String> {
	is_channel_id(value).then(|| value.to_owned())
}

/// `videoId(value)`: `/^[A-Za-z0-9_-]{11}$/u`, looser than the app's `isVideoId`.
fn video_id(value: &str) -> Option<String> {
	(value.len() == 11
		&& value
			.bytes()
			.all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
	.then(|| value.to_owned())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum UrlKind {
	Channel,
	Video,
}

/// `urlId(value, kind)`: the channel or video id of a YouTube URL.
fn url_id(value: &str, kind: UrlKind) -> Option<String> {
	let url = url::Url::parse(value).ok()?;
	let host = url.host_str()?;

	if ![
		"youtube.com",
		"www.youtube.com",
		"m.youtube.com",
		"youtu.be",
	]
	.contains(&host)
	{
		return None;
	}

	match kind {
		UrlKind::Channel => match url.path().strip_prefix("/channel/") {
			Some(id) => channel_id(id),
			None => channel_id(&search_param(&url, "channel_id")?),
		},
		UrlKind::Video if host == "youtu.be" => video_id(url.path().get(1..).unwrap_or("")),
		UrlKind::Video => video_id(&search_param(&url, "v")?),
	}
}

fn history_entry(video_id: String, watched_at: f64, title: Option<String>) -> HistoryEntry {
	HistoryEntry {
		video_id,
		watched_at,
		title,
		channel_id: None,
		channel_title: None,
	}
}

fn non_empty(text: &str) -> Option<String> {
	(!text.is_empty()).then(|| text.to_owned())
}

/// `parseExport`: recognizes the upload and parses it with its format's parser. `cancel` stops a
/// long parse (a large JSON document, the `NewPipe` database).
pub fn parse_export(
	bytes: &[u8],
	now: f64,
	cancel: &Arc<AtomicBool>,
) -> Result<ParsedExport, ImportError> {
	let prefix = text::decode(&bytes[..bytes.len().min(16)]);

	if prefix.starts_with("PK\u{3}\u{4}") {
		return parse_newpipe_database(&extract_newpipe_database(bytes)?, now, cancel);
	}

	if prefix == "SQLite format 3\0" {
		return parse_newpipe_database(bytes, now, cancel);
	}

	let decoded = text::decode(bytes);
	let content = js::trim(text::strip_bom(&decoded));

	if content.starts_with('<') {
		return parse_xml_export(content);
	}

	let parse =
		|text: &str| json::parse_cancellable(text, cancel).map_err(|_| ImportError::Aborted);
	let value = parse(content)?;
	let source = Value::record(value.as_ref());
	let profile = source.has("name") || source.has("_id");

	if source.has("app_version") && Value::is_array(source.get("subscriptions")) {
		return Ok(newpipe_subscriptions(
			Value::rows(source.get("subscriptions"))
				.iter()
				.map(|row| Row::Json(Value::record(Some(row)))),
		));
	}

	if Value::is_array(source.get("watch_history"))
		|| (!profile
			&& Value::is_array(source.get("subscriptions"))
			&& !Value::rows(source.get("subscriptions"))
				.iter()
				.any(|row| Value::record(Some(row)).has("id")))
		|| Value::is_array(source.get("playlists"))
	{
		return Ok(parse_invidious(source, now));
	}

	let lines: Vec<Option<Value>>;
	let documents: Vec<Option<&Value>> = match &value {
		Some(Value::Array(items)) => items.iter().map(Some).collect(),
		Some(value) => vec![Some(value)],
		None => {
			lines = content
				.split('\n')
				.map(|line| line.strip_suffix('\r').unwrap_or(line))
				.filter(|line| !line.is_empty())
				// A line is a small document the parser never pauses in: the lines are where to stop
				.map(|line| {
					if cancel.load(Ordering::Relaxed) {
						return Err(ImportError::Aborted);
					}
					parse(line)
				})
				.collect::<Result<_, _>>()?;
			lines.iter().map(Option::as_ref).collect()
		}
	};
	let records: Vec<&json::Object> = documents
		.iter()
		.map(|value| Value::record(*value))
		.collect();

	if records.iter().any(|row| row.has("playlistName")) {
		return Ok(freetube_playlists(&records, now));
	}

	if records
		.iter()
		.any(|row| row.has("videoId") && row.has("timeWatched"))
	{
		return Ok(freetube_history(&records));
	}

	if records
		.iter()
		.any(|row| Value::is_array(row.get("subscriptions")))
	{
		return Ok(freetube_profiles(&records));
	}

	Err(ImportError::of_kind(FormatKind::Unrecognized, SUPPORTED))
}

/// `parseInvidious`.
fn parse_invidious(source: &json::Object, now: f64) -> ParsedExport {
	let mut result = ParsedExport::empty("Invidious");

	for row in Value::rows(source.get("subscriptions")) {
		match channel_id(Field::Json(row).text()) {
			Some(id) => result.subscriptions.items.push(Subscription {
				channel_id: id.clone(),
				title: id,
			}),
			None => result.subscriptions.skipped += 1,
		}
	}

	for (index, row) in Value::rows(source.get("watch_history")).iter().enumerate() {
		match video_id(Field::Json(row).text()) {
			#[expect(clippy::cast_precision_loss, reason = "an array index, far below 2^53")]
			Some(id) => result
				.history
				.items
				.push(history_entry(id, now - index as f64 * 1000.0, None)),
			None => result.history.skipped += 1,
		}
	}

	for row in Value::rows(source.get("playlists")) {
		let playlist = Value::record(Some(row));
		let title = js::trim(Field::json(playlist.get("title")).text());

		if title.is_empty() || !Value::is_array(playlist.get("videos")) {
			result.playlists.skipped += 1;
			continue;
		}

		let mut videos = Vec::new();

		for (index, entry) in Value::rows(playlist.get("videos")).iter().enumerate() {
			match video_id(Field::Json(entry).text()) {
				#[expect(clippy::cast_precision_loss, reason = "an array index, far below 2^53")]
				Some(id) => videos.push(PlaylistVideo {
					video_id: id,
					added_at: now + index as f64,
				}),
				None => result.playlists.skipped += 1,
			}
		}

		result.playlists.items.push(Playlist {
			title: title.to_owned(),
			kind: None,
			videos,
		});
	}

	result
}

/// `parseFreeTube(…, 'profiles')`.
fn freetube_profiles(records: &[&json::Object]) -> ParsedExport {
	let mut result = ParsedExport::empty("FreeTube");
	let all_channels = records
		.iter()
		.find(|row| matches!(row.get("name"), Some(Value::String(name)) if name == "All Channels"));
	let profiles: Vec<&json::Object> = match all_channels {
		Some(profile) => vec![profile],
		None => records.to_vec(),
	};
	let mut seen = std::collections::HashSet::new();

	for profile in profiles {
		if !Value::is_array(profile.get("subscriptions")) {
			result.subscriptions.skipped += 1;
		}

		for value in Value::rows(profile.get("subscriptions")) {
			let row = Value::record(Some(value));

			match channel_id(Field::json(row.get("id")).text()) {
				None => result.subscriptions.skipped += 1,
				Some(id) => {
					if seen.insert(id.clone()) {
						let title = non_empty(Field::json(row.get("name")).text())
							.unwrap_or_else(|| id.clone());
						result.subscriptions.items.push(Subscription {
							channel_id: id,
							title,
						});
					}
				}
			}
		}
	}

	result
}

/// `parseFreeTube(…, 'playlists')`.
fn freetube_playlists(records: &[&json::Object], now: f64) -> ParsedExport {
	let mut result = ParsedExport::empty("FreeTube");

	for row in records {
		let title = js::trim(Field::json(row.get("playlistName")).text());

		if title.is_empty() || !Value::is_array(row.get("videos")) {
			result.playlists.skipped += 1;
			continue;
		}

		let mut videos = Vec::new();

		for value in Value::rows(row.get("videos")) {
			let video = Value::record(Some(value));

			match video_id(Field::json(video.get("videoId")).text()) {
				Some(id) => videos.push(PlaylistVideo {
					video_id: id,
					added_at: timestamp(Field::json(video.get("timeAdded"))).unwrap_or(now),
				}),
				None => result.playlists.skipped += 1,
			}
		}

		result.playlists.items.push(Playlist {
			title: title.to_owned(),
			kind: None,
			videos,
		});
	}

	result
}

/// `parseFreeTube(…, 'history')`.
fn freetube_history(records: &[&json::Object]) -> ParsedExport {
	let mut result = ParsedExport::empty("FreeTube");

	for row in records {
		let id = video_id(Field::json(row.get("videoId")).text());
		let time = timestamp(Field::json(row.get("timeWatched")));

		match (id, time) {
			(Some(id), Some(time)) => result.history.items.push(history_entry(
				id,
				time,
				non_empty(Field::json(row.get("title")).text()),
			)),
			_ => result.history.skipped += 1,
		}
	}

	result
}

/// A subscriptions row of `NewPipe`'s JSON export or of its database: both share the columns.
enum Row<'a> {
	Json(&'a json::Object),
	Cells {
		names: &'a [String],
		cells: &'a [Cell],
	},
}

impl<'a> Row<'a> {
	fn field(&self, name: &str) -> Field<'a> {
		match self {
			Self::Json(object) => Field::json(object.get(name)),
			Self::Cells { names, cells } => names
				.iter()
				.position(|column| column == name)
				.and_then(|at| cells.get(at))
				.map_or(Field::Missing, Field::Cell),
		}
	}
}

/// `subscriptionExport`.
fn newpipe_subscriptions<'a>(rows: impl Iterator<Item = Row<'a>>) -> ParsedExport {
	let mut result = ParsedExport::empty("NewPipe");

	for row in rows {
		let id = if row.field("service_id").is_zero() {
			url_id(row.field("url").text(), UrlKind::Channel)
		} else {
			None
		};

		match id {
			Some(id) => {
				let title = non_empty(row.field("name").text()).unwrap_or_else(|| id.clone());
				result.subscriptions.items.push(Subscription {
					channel_id: id,
					title,
				});
			}
			None => result.subscriptions.skipped += 1,
		}
	}

	result
}

/// The cells of a `NewPipe` database row, by column name.
fn get<'a>(table: &'a Table, row: &'a [Cell], name: &str) -> Field<'a> {
	Row::Cells {
		names: &table.names,
		cells: row,
	}
	.field(name)
}

/// A `Map` key as JavaScript compares it (`SameValueZero`): numbers by value whatever their column
/// type (`-0` is `0`). A blob is a new object, equal to no other key: it has none.
#[derive(PartialEq, Eq, Hash)]
enum Key {
	Null,
	Number(u64),
	Text(String),
	Missing,
}

fn key(field: Field<'_>) -> Option<Key> {
	match field {
		Field::Cell(Cell::Null) => Some(Key::Null),
		Field::Cell(Cell::Number(n)) => Some(Key::Number(if *n == 0.0 {
			0
		} else if n.is_nan() {
			f64::NAN.to_bits()
		} else {
			n.to_bits()
		})),
		Field::Cell(Cell::Text(text)) => Some(Key::Text(text.clone())),
		Field::Cell(Cell::Blob) => None,
		_ => Some(Key::Missing),
	}
}

/// The tables `parseNewPipeDatabase` reads.
const NEWPIPE_TABLES: [&str; 5] = [
	"subscriptions",
	"stream_history",
	"streams",
	"playlists",
	"playlist_stream_join",
];

/// `parseNewPipeDatabase`: the database, written to a private temporary file and opened read-only.
pub fn parse_newpipe_database(
	bytes: &[u8],
	now: f64,
	cancel: &Arc<AtomicBool>,
) -> Result<ParsedExport, ImportError> {
	let path = std::env::temp_dir().join(format!("sousvide-newpipe-{}.db", random_id()));
	let result = read_newpipe(&path, bytes, now, cancel, Limits::DEFAULT);
	let _ = std::fs::remove_file(&path);

	result.map_err(|failure| match failure {
		Failure::Cancelled => ImportError::Aborted,
		Failure::Invalid(reason) => {
			eprintln!("[import] cannot read a NewPipe database: {reason}");
			ImportError::format("Invalid or unsupported NewPipe database export")
		}
	})
}

fn random_id() -> String {
	let mut bytes = [0_u8; 16];
	let _ = getrandom::fill(&mut bytes);
	crate::api::areas::imports::hex(&bytes)
}

fn read_newpipe(
	path: &std::path::Path,
	bytes: &[u8],
	now: f64,
	cancel: &Arc<AtomicBool>,
	limits: Limits,
) -> Result<ParsedExport, Failure> {
	let invalid = |error: std::io::Error| Failure::Invalid(error.to_string());
	let mut file = std::fs::OpenOptions::new()
		.write(true)
		.create_new(true)
		.mode(0o600)
		.open(path)
		.map_err(invalid)?;
	file.write_all(bytes).map_err(invalid)?;
	drop(file);

	let mut database = UploadedDatabase::open(path, bytes, &NEWPIPE_TABLES, cancel, limits)?;

	let subscriptions = database.query("SELECT service_id, url, name FROM subscriptions")?;
	let mut result = newpipe_subscriptions(subscriptions.rows.iter().map(|row| Row::Cells {
		names: &subscriptions.names,
		cells: row,
	}));
	drop(subscriptions);

	let history = database.query(
		"SELECT s.service_id, s.url, s.title, h.access_date FROM stream_history h JOIN streams s ON s.uid = h.stream_id",
	)?;

	for row in &history.rows {
		let id = if get(&history, row, "service_id").is_zero() {
			url_id(get(&history, row, "url").text(), UrlKind::Video)
		} else {
			None
		};
		let time = timestamp(get(&history, row, "access_date"));

		match (id, time) {
			(Some(id), Some(time)) => result.history.items.push(history_entry(
				id,
				time,
				non_empty(get(&history, row, "title").text()),
			)),
			_ => result.history.skipped += 1,
		}
	}
	drop(history);

	let playlists = database.query("SELECT uid, name FROM playlists ORDER BY uid")?;
	let streams = database.query(
		"SELECT j.playlist_id, j.join_index, s.service_id, s.url FROM playlist_stream_join j JOIN streams s ON s.uid = j.stream_id ORDER BY j.playlist_id, j.join_index",
	)?;

	// `byPlaylist`: the streams by playlist id, in their order.
	let mut groups: HashMap<Key, Vec<&[Cell]>> = HashMap::new();

	for stream in &streams.rows {
		if let Some(id) = key(get(&streams, stream, "playlist_id")) {
			groups.entry(id).or_default().push(stream);
		}
	}

	// Playlist rows may share a `uid`, each taking all its streams: the videos they come to count
	// against the row limit too
	let mut materialized = 0_usize;

	for row in &playlists.rows {
		if cancel.load(Ordering::Relaxed) {
			return Err(Failure::Cancelled);
		}

		let title = js::trim(get(&playlists, row, "name").text());

		if title.is_empty() {
			result.playlists.skipped += 1;
			continue;
		}

		let members = key(get(&playlists, row, "uid"))
			.and_then(|uid| groups.get(&uid))
			.map_or(&[][..], Vec::as_slice);
		materialized += members.len();

		if materialized > limits.rows {
			return Err(Failure::Invalid(
				"its playlists come to more videos than the row limit".to_owned(),
			));
		}

		let mut videos = Vec::new();

		for (index, stream) in members.iter().enumerate() {
			let id = if get(&streams, stream, "service_id").is_zero() {
				url_id(get(&streams, stream, "url").text(), UrlKind::Video)
			} else {
				None
			};

			match id {
				#[expect(clippy::cast_precision_loss, reason = "an array index, far below 2^53")]
				Some(id) => videos.push(PlaylistVideo {
					video_id: id,
					added_at: now + index as f64,
				}),
				None => result.playlists.skipped += 1,
			}
		}

		result.playlists.items.push(Playlist {
			title: title.to_owned(),
			kind: None,
			videos,
		});
	}

	Ok(result)
}

/// `parseXmlExport`: OPML, or no format at all.
fn parse_xml_export(content: &str) -> Result<ParsedExport, ImportError> {
	let Some(root) = xml::parse(content) else {
		return Err(ImportError::format("Invalid OPML export"));
	};

	let opml: Vec<&Element> = root
		.iter()
		.filter(|element| element.name == "opml")
		.collect();

	if opml.is_empty() {
		return Err(ImportError::of_kind(FormatKind::Unrecognized, SUPPORTED));
	}

	let mut result = ParsedExport::empty("OPML");

	// `record(root.opml).body`: one `opml` holding one `body`; repeated, either is an array.
	let body = match opml.as_slice() {
		[opml] if opml.is_object() => {
			let bodies: Vec<&Element> = opml.named("body").collect();
			match bodies.as_slice() {
				[body] => Some(*body),
				_ => None,
			}
		}
		_ => None,
	};

	let mut pending: Vec<&Element> = body.into_iter().collect();

	while let Some(row) = pending.pop() {
		if !row.is_object() {
			continue;
		}

		if let Some(url) = row.attribute("xmlUrl") {
			match url_id(url, UrlKind::Channel) {
				Some(id) => {
					let title = [row.attribute("title"), row.attribute("text")]
						.into_iter()
						.flatten()
						.find(|title| !title.is_empty())
						.map_or_else(|| id.clone(), str::to_owned);
					result.subscriptions.items.push(Subscription {
						channel_id: id,
						title,
					});
				}
				None => result.subscriptions.skipped += 1,
			}
		}

		pending.extend(row.named("outline").rev());
	}

	Ok(result)
}

#[cfg(test)]
mod tests {
	use super::*;

	fn never() -> Arc<AtomicBool> {
		Arc::new(AtomicBool::new(false))
	}

	#[test]
	fn reads_an_opml_export() {
		let parsed = parse_export(
			b"<?xml version=\"1.0\"?><opml version=\"1.1\"><body><outline text=\"YouTube\"><outline text=\"A\" xmlUrl=\"https://www.youtube.com/feeds/videos.xml?channel_id=UCuAXFkgsw1L7xaCfnd5JJOw\"/><outline xmlUrl=\"https://example.com/\"/></outline></body></opml>",
			0.0,
			&never(),
		)
		.unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(parsed.format, "OPML");
		assert_eq!(parsed.subscriptions.items[0].title, "A");
		assert_eq!(parsed.subscriptions.skipped, 1);
	}

	#[test]
	fn tells_the_json_exports_apart() {
		let invidious = parse_export(
			br#"{"subscriptions":["UCuAXFkgsw1L7xaCfnd5JJOw","x"],"watch_history":["dQw4w9WgXcQ"],"playlists":[{"title":" P ","videos":["dQw4w9WgXcQ","bad"]}]}"#,
			1000.0,
			&never(),
		)
		.unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(invidious.format, "Invidious");
		assert_eq!(invidious.subscriptions.skipped, 1);
		assert_eq!(invidious.playlists.items[0].title, "P");
		assert_eq!(invidious.playlists.skipped, 1);

		let freetube = parse_export(
			b"{\"videoId\":\"dQw4w9WgXcQ\",\"timeWatched\":5,\"title\":\"T\"}\n{\"videoId\":\"x\",\"timeWatched\":5}\n",
			0.0,
			&never(),
		)
		.unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(freetube.format, "FreeTube");
		assert_eq!(freetube.history.items.len(), 1);
		assert_eq!(freetube.history.skipped, 1);

		assert!(matches!(
			parse_export(b"{}", 0.0, &never()),
			Err(ImportError::Format {
				kind: FormatKind::Unrecognized,
				..
			})
		));
		assert!(matches!(
			parse_export(b"<html><body/></html>", 0.0, &never()),
			Err(ImportError::Format {
				kind: FormatKind::Unrecognized,
				..
			})
		));
		assert!(matches!(
			parse_export(b"<opml>", 0.0, &never()),
			Err(ImportError::Format {
				kind: FormatKind::Takeout,
				..
			})
		));
	}

	const NEWPIPE_SCHEMA: &str = "CREATE TABLE streams (uid INTEGER PRIMARY KEY, service_id INTEGER, url TEXT, title TEXT); CREATE TABLE stream_history (stream_id INTEGER, access_date INTEGER); CREATE TABLE playlists (uid INTEGER PRIMARY KEY, name TEXT); CREATE TABLE playlist_stream_join (playlist_id INTEGER, stream_id INTEGER, join_index INTEGER);";
	const SUBSCRIPTIONS: &str =
		"CREATE TABLE subscriptions (service_id INTEGER, url TEXT, name TEXT);";

	/// A `NewPipe` database made by `sql`, as the bytes of its file.
	fn database(sql: &str) -> Vec<u8> {
		let path = std::env::temp_dir().join(format!("sousvide-newpipe-test-{}.db", random_id()));
		let connection = rusqlite::Connection::open(&path).unwrap_or_else(|e| panic!("{e}"));
		connection
			.execute_batch(sql)
			.unwrap_or_else(|e| panic!("{e}"));
		drop(connection);
		let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{e}"));
		let _ = std::fs::remove_file(&path);
		bytes
	}

	fn read(
		bytes: &[u8],
		cancel: &Arc<AtomicBool>,
		limits: Limits,
	) -> Result<ParsedExport, Failure> {
		let path = std::env::temp_dir().join(format!("sousvide-newpipe-test-{}.db", random_id()));
		let result = read_newpipe(&path, bytes, 0.0, cancel, limits);
		let _ = std::fs::remove_file(&path);
		result
	}

	fn is_invalid(result: Result<ParsedExport, ImportError>) -> bool {
		matches!(result, Err(ImportError::Format { message, .. }) if message == "Invalid or unsupported NewPipe database export")
	}

	const CHANNEL: &str = "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw";

	#[test]
	fn reads_a_newpipe_database() {
		let bytes = database(&format!(
			"{SUBSCRIPTIONS}{NEWPIPE_SCHEMA} INSERT INTO subscriptions VALUES (0, '{CHANNEL}', 'A'), (1, '{CHANNEL}', 'B'); INSERT INTO streams VALUES (1, 0, 'https://youtu.be/dQw4w9WgXcQ', 'T'); INSERT INTO stream_history VALUES (1, 1700000000000), (1, 1700000001000); INSERT INTO playlists VALUES (1, ' P '), (2, ''); INSERT INTO playlist_stream_join VALUES (1, 1, 0), (1.0, 1, 1);"
		));
		let parsed =
			parse_newpipe_database(&bytes, 0.0, &never()).unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(parsed.subscriptions.items.len(), 1);
		assert_eq!(parsed.subscriptions.skipped, 1);
		assert_eq!(parsed.history.items.len(), 2);
		assert_eq!(parsed.playlists.items.len(), 1);
		assert_eq!(parsed.playlists.items[0].title, "P");
		// `1` and `1.0` are one `Map` key, as in JavaScript.
		assert_eq!(parsed.playlists.items[0].videos.len(), 2);
		assert_eq!(parsed.playlists.skipped, 1);
	}

	/// A 20 KB database whose `subscriptions` view made 100,000 rows (without the `LIMIT`, rows
	/// without end): Bun reads it, the engine refuses anything but a real table.
	#[test]
	fn refuses_views_and_virtual_tables() {
		let recursive = |limit: &str| {
			database(&format!(
				"{NEWPIPE_SCHEMA} CREATE VIEW subscriptions AS WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n{limit}) SELECT 0 AS service_id, '{CHANNEL}' AS url, 'name' AS name FROM n;"
			))
		};
		assert!(is_invalid(parse_newpipe_database(
			&recursive(" LIMIT 100000"),
			0.0,
			&never()
		)));
		assert!(is_invalid(parse_newpipe_database(
			&recursive(""),
			0.0,
			&never()
		)));

		let virtual_table = database(&format!(
			"{NEWPIPE_SCHEMA} CREATE VIRTUAL TABLE subscriptions USING fts5(service_id, url, name);"
		));
		assert!(is_invalid(parse_newpipe_database(
			&virtual_table,
			0.0,
			&never()
		)));

		let missing = database(NEWPIPE_SCHEMA);
		assert!(is_invalid(parse_newpipe_database(&missing, 0.0, &never())));
	}

	#[test]
	fn refuses_a_wal_database_as_bun_does() {
		let mut bytes = database(&format!("{SUBSCRIPTIONS}{NEWPIPE_SCHEMA}"));
		assert!(parse_newpipe_database(&bytes, 0.0, &never()).is_ok());
		// Bun's read-only open fails on the WAL read version, whatever the write version.
		bytes[19] = 2;
		assert!(is_invalid(parse_newpipe_database(&bytes, 0.0, &never())));
		bytes[18] = 2;
		bytes[19] = 1;
		assert!(parse_newpipe_database(&bytes, 0.0, &never()).is_ok());
	}

	/// A generated column runs its expression on every row read, as one instruction whatever it
	/// costs; a stored value past `SQLITE_LIMIT_LENGTH` is refused too.
	#[test]
	fn refuses_generated_columns_and_huge_values() {
		let generated = database(&format!(
			"{NEWPIPE_SCHEMA} CREATE TABLE subscriptions (service_id INTEGER, url TEXT, name TEXT GENERATED ALWAYS AS (length(printf('%.*c', 900000, 'x'))) VIRTUAL); INSERT INTO subscriptions (service_id, url) VALUES (0, '{CHANNEL}');"
		));
		assert!(is_invalid(parse_newpipe_database(
			&generated,
			0.0,
			&never()
		)));

		let huge = database(&format!(
			"{SUBSCRIPTIONS}{NEWPIPE_SCHEMA} INSERT INTO subscriptions VALUES (0, '{CHANNEL}', printf('%.*c', 2000000, 'x'));"
		));
		assert!(is_invalid(parse_newpipe_database(&huge, 0.0, &never())));
	}

	#[test]
	fn stops_at_the_limits_and_on_cancel() {
		let bytes = database(&format!(
			"{SUBSCRIPTIONS}{NEWPIPE_SCHEMA} WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n LIMIT 5000) INSERT INTO subscriptions SELECT 0, '{CHANNEL}', 'name ' || x FROM n;"
		));
		assert!(read(&bytes, &never(), Limits::DEFAULT).is_ok());

		let limited =
			|limits: Limits| matches!(read(&bytes, &never(), limits), Err(Failure::Invalid(_)));
		assert!(limited(Limits {
			rows: 4999,
			..Limits::DEFAULT
		}));
		assert!(limited(Limits {
			text: 1000,
			..Limits::DEFAULT
		}));
		assert!(limited(Limits {
			checks: 1,
			..Limits::DEFAULT
		}));

		let cancelled = Arc::new(AtomicBool::new(true));
		assert!(matches!(
			read(&bytes, &cancelled, Limits::DEFAULT),
			Err(Failure::Cancelled)
		));
		assert!(matches!(
			parse_newpipe_database(&bytes, 0.0, &cancelled),
			Err(ImportError::Aborted)
		));
	}

	/// 100 playlist rows sharing a `uid`, with 100 streams, are 10,000 videos from 200 rows.
	#[test]
	fn counts_the_videos_of_playlists_sharing_an_id_against_the_row_limit() {
		let bytes = database(&format!(
			"{SUBSCRIPTIONS} CREATE TABLE streams (uid INTEGER PRIMARY KEY, service_id INTEGER, url TEXT, title TEXT); CREATE TABLE stream_history (stream_id INTEGER, access_date INTEGER); CREATE TABLE playlists (uid INTEGER, name TEXT); CREATE TABLE playlist_stream_join (playlist_id INTEGER, stream_id INTEGER, join_index INTEGER); INSERT INTO streams VALUES (1, 0, 'https://youtu.be/dQw4w9WgXcQ', 'T'); WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n LIMIT 100) INSERT INTO playlists SELECT 1, 'P' FROM n; WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n LIMIT 100) INSERT INTO playlist_stream_join SELECT 1, 1, x FROM n;"
		));
		let videos = read(&bytes, &never(), Limits::DEFAULT).map(|parsed| {
			parsed
				.playlists
				.items
				.iter()
				.map(|p| p.videos.len())
				.sum::<usize>()
		});
		assert!(matches!(videos, Ok(10_000)));
		assert!(matches!(
			read(
				&bytes,
				&never(),
				Limits {
					rows: 5000,
					..Limits::DEFAULT
				}
			),
			Err(Failure::Invalid(_))
		));
	}

	#[test]
	fn a_line_delimited_export_stops_once_cancelled() {
		let lines = "{\"videoId\":\"dQw4w9WgXcQ\",\"timeWatched\":1}\n".repeat(1000);
		let raised = Arc::new(AtomicBool::new(true));
		assert!(matches!(
			parse_export(lines.as_bytes(), 0.0, &raised),
			Err(ImportError::Aborted)
		));
		assert!(parse_export(lines.as_bytes(), 0.0, &never()).is_ok());
	}
}
