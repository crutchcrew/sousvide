//! Other apps' exports: `formats/{detect,common,invidious,freetube,newpipe,opml}.ts`. The format is
//! recognized from the content alone, never the file's name or type.

use std::io::Write as _;
use std::os::unix::fs::OpenOptionsExt as _;

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};

use super::date;
use super::error::{FormatKind, ImportError};
use super::json::{self, Value};
use super::takeout::{HistoryEntry, Parsed, Playlist, PlaylistVideo, Subscription, search_param};
use super::text;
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

/// `parseExport`: recognizes the upload and parses it with its format's parser.
pub fn parse_export(bytes: &[u8], now: f64) -> Result<ParsedExport, ImportError> {
	let prefix = text::decode(&bytes[..bytes.len().min(16)]);

	if prefix.starts_with("PK\u{3}\u{4}") {
		return parse_newpipe_database(&extract_newpipe_database(bytes)?, now);
	}

	if prefix == "SQLite format 3\0" {
		return parse_newpipe_database(bytes, now);
	}

	let decoded = text::decode(bytes);
	let content = js::trim(text::strip_bom(&decoded));

	if content.starts_with('<') {
		return parse_xml_export(content);
	}

	let value = json::parse(content);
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
				.map(json::parse)
				.collect();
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
	Cells(&'a [(String, Cell)]),
}

impl<'a> Row<'a> {
	fn field(&self, name: &str) -> Field<'a> {
		match self {
			Self::Json(object) => Field::json(object.get(name)),
			Self::Cells(cells) => cells
				.iter()
				.find(|(column, _)| column == name)
				.map_or(Field::Missing, |(_, cell)| Field::Cell(cell)),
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

fn cell(value: ValueRef<'_>) -> Cell {
	match value {
		ValueRef::Null => Cell::Null,
		#[expect(
			clippy::cast_precision_loss,
			reason = "bun:sqlite reads an INTEGER as a JavaScript number, rounding past 2^53 alike"
		)]
		ValueRef::Integer(n) => Cell::Number(n as f64),
		ValueRef::Real(n) => Cell::Number(n),
		ValueRef::Text(text) => Cell::Text(String::from_utf8_lossy(text).into_owned()),
		ValueRef::Blob(_) => Cell::Blob,
	}
}

fn query(connection: &Connection, sql: &str) -> rusqlite::Result<Vec<Vec<(String, Cell)>>> {
	let mut statement = connection.prepare(sql)?;
	let names: Vec<String> = statement.column_names().map(str::to_owned).collect();
	let mut rows = statement.query([])?;
	let mut out = Vec::new();

	while let Some(row) = rows.next()? {
		let mut cells = Vec::with_capacity(names.len());
		for (index, name) in names.iter().enumerate() {
			cells.push((name.clone(), cell(row.get_ref(index)?)));
		}
		out.push(cells);
	}

	Ok(out)
}

/// A row of the `NewPipe` database: its cells by column.
type DbRow = Vec<(String, Cell)>;

fn get<'a>(row: &'a [(String, Cell)], name: &str) -> Field<'a> {
	Row::Cells(row).field(name)
}

/// A `Map` key as JavaScript compares it (`SameValueZero`): numbers by value whatever their column
/// type, a blob never equal to another.
#[derive(PartialEq)]
enum Key {
	Null,
	Number(f64),
	Text(String),
	Missing,
}

fn key(field: Field<'_>) -> Option<Key> {
	match field {
		Field::Cell(Cell::Null) => Some(Key::Null),
		Field::Cell(Cell::Number(n)) => Some(Key::Number(*n)),
		Field::Cell(Cell::Text(text)) => Some(Key::Text(text.clone())),
		Field::Cell(Cell::Blob) => None,
		_ => Some(Key::Missing),
	}
}

/// `parseNewPipeDatabase`: the database, written to a private temporary file and opened read-only.
pub fn parse_newpipe_database(bytes: &[u8], now: f64) -> Result<ParsedExport, ImportError> {
	let path = std::env::temp_dir().join(format!("sousvide-newpipe-{}.db", random_id()));
	let result = read_newpipe(&path, bytes, now);
	let _ = std::fs::remove_file(&path);

	result.map_err(|_| ImportError::format("Invalid or unsupported NewPipe database export"))
}

fn random_id() -> String {
	let mut bytes = [0_u8; 16];
	let _ = getrandom::fill(&mut bytes);
	crate::api::areas::imports::hex(&bytes)
}

fn read_newpipe(path: &std::path::Path, bytes: &[u8], now: f64) -> Result<ParsedExport, String> {
	let mut file = std::fs::OpenOptions::new()
		.write(true)
		.create_new(true)
		.mode(0o600)
		.open(path)
		.map_err(|error| error.to_string())?;
	file.write_all(bytes).map_err(|error| error.to_string())?;
	drop(file);

	let connection = Connection::open_with_flags(
		path,
		OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
	)
	.map_err(|error| error.to_string())?;
	let run = |sql: &str| query(&connection, sql).map_err(|error| error.to_string());

	let subscriptions = run("SELECT service_id, url, name FROM subscriptions")?;
	let mut result = newpipe_subscriptions(subscriptions.iter().map(|row| Row::Cells(row)));

	let history = run(
		"SELECT s.service_id, s.url, s.title, h.access_date FROM stream_history h JOIN streams s ON s.uid = h.stream_id",
	)?;

	for row in &history {
		let id = if get(row, "service_id").is_zero() {
			url_id(get(row, "url").text(), UrlKind::Video)
		} else {
			None
		};
		let time = timestamp(get(row, "access_date"));

		match (id, time) {
			(Some(id), Some(time)) => result.history.items.push(history_entry(
				id,
				time,
				non_empty(get(row, "title").text()),
			)),
			_ => result.history.skipped += 1,
		}
	}

	let playlists = run("SELECT uid, name FROM playlists ORDER BY uid")?;
	let streams = run(
		"SELECT j.playlist_id, j.join_index, s.service_id, s.url FROM playlist_stream_join j JOIN streams s ON s.uid = j.stream_id ORDER BY j.playlist_id, j.join_index",
	)?;

	// `byPlaylist`: the streams by playlist id, in the order of their first appearance.
	let mut groups: Vec<(Option<Key>, Vec<&DbRow>)> = Vec::new();

	for stream in &streams {
		let id = key(get(stream, "playlist_id"));
		match groups
			.iter_mut()
			.find(|(group, _)| group.is_some() && *group == id)
		{
			Some((_, members)) => members.push(stream),
			None => groups.push((id, vec![stream])),
		}
	}

	for row in &playlists {
		let title = js::trim(get(row, "name").text());

		if title.is_empty() {
			result.playlists.skipped += 1;
			continue;
		}

		let uid = key(get(row, "uid"));
		let members = groups
			.iter()
			.find(|(group, _)| uid.is_some() && *group == uid)
			.map_or(&[][..], |(_, members)| members.as_slice());
		let mut videos = Vec::new();

		for (index, stream) in members.iter().enumerate() {
			let id = if get(stream, "service_id").is_zero() {
				url_id(get(stream, "url").text(), UrlKind::Video)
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

	#[test]
	fn reads_an_opml_export() {
		let parsed = parse_export(
			b"<?xml version=\"1.0\"?><opml version=\"1.1\"><body><outline text=\"YouTube\"><outline text=\"A\" xmlUrl=\"https://www.youtube.com/feeds/videos.xml?channel_id=UCuAXFkgsw1L7xaCfnd5JJOw\"/><outline xmlUrl=\"https://example.com/\"/></outline></body></opml>",
			0.0,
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
		)
		.unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(invidious.format, "Invidious");
		assert_eq!(invidious.subscriptions.skipped, 1);
		assert_eq!(invidious.playlists.items[0].title, "P");
		assert_eq!(invidious.playlists.skipped, 1);

		let freetube = parse_export(
			b"{\"videoId\":\"dQw4w9WgXcQ\",\"timeWatched\":5,\"title\":\"T\"}\n{\"videoId\":\"x\",\"timeWatched\":5}\n",
			0.0,
		)
		.unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(freetube.format, "FreeTube");
		assert_eq!(freetube.history.items.len(), 1);
		assert_eq!(freetube.history.skipped, 1);

		assert!(matches!(
			parse_export(b"{}", 0.0),
			Err(ImportError::Format {
				kind: FormatKind::Unrecognized,
				..
			})
		));
		assert!(matches!(
			parse_export(b"<html><body/></html>", 0.0),
			Err(ImportError::Format {
				kind: FormatKind::Unrecognized,
				..
			})
		));
		assert!(matches!(
			parse_export(b"<opml>", 0.0),
			Err(ImportError::Format {
				kind: FormatKind::Takeout,
				..
			})
		));
	}
}
