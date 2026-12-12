//! Reading ZIP archives: the Google Takeout (`takeout-zip.ts`, `zip-stream.ts`,
//! `takeout-entries.ts`) and the `NewPipe` export (`formats/zip.ts`).
//!
//! The `zip` crate is not used: the TS reads the central directory itself and accepts and refuses
//! archives by its own rules (the end record must close the file, an encrypted entry has no method,
//! CRCs are never checked, names are UTF-8 whatever the flags say), and those rules decide which
//! error an upload gets. Entries are inflated with `flate2` a step at a time, so the output waiting
//! to be read stays small and the caps hold whatever a header declares.
//!
//! One difference stays: `fflate`, which the TS inflates with, does not check a stored block's
//! `NLEN` against its `LEN`; zlib does. A hand-made archive with such a block is read by Bun and
//! refused here as `Invalid ZIP archive`. No real exporter writes one.

use std::collections::HashSet;
use std::fs::File;
use std::os::unix::fs::FileExt as _;

use flate2::{Decompress, FlushDecompress, Status};

use super::error::{FormatKind, ImportError};
use super::takeout::{Chunks, TakeoutKind, takeout_kind};
use super::text;

/// A Takeout of every Google product lists thousands of entries; only the YouTube ones are read.
const MAX_ENTRIES: usize = 50_000;
const END_RECORD: u64 = 22;
const MAX_COMMENT: u64 = 65_535;
const SIGNATURE_END: u32 = 0x0605_4b50;
const SIGNATURE_CENTRAL: u32 = 0x0201_4b50;
const SIGNATURE_LOCAL: u32 = 0x0403_4b50;
/// Inflating this much input at a time bounds the output of one step to about 4 MB.
const INPUT_STEP: usize = 4096;
/// `BODY_LIMITS.import`: one subscriptions or playlist file.
pub const FILE_LIMIT: u64 = 5 * 1024 * 1024;
/// `BODY_LIMITS.importBatch`: the playlist files of one import together.
pub const BATCH_LIMIT: u64 = 50 * 1024 * 1024;
/// `BODY_LIMITS.history`.
pub const HISTORY_LIMIT: u64 = 200 * 1024 * 1024;
const MAX_PLAYLIST_FILES: usize = 200;
const MAX_SNIFFED: usize = 1000;
/// `SNIFF_BYTES`: how much of a file is looked at.
const SNIFF_BYTES: usize = 16 * 1024;
/// What a history exported as HTML is told.
pub const HTML_HISTORY: &str = "The watch history in this archive is HTML, which can’t be imported. Export it from Google Takeout again with JSON as the history format";

fn invalid() -> ImportError {
	ImportError::format("Invalid ZIP archive")
}

fn u16_at(bytes: &[u8], at: usize) -> u64 {
	u64::from(u16::from_le_bytes([bytes[at], bytes[at + 1]]))
}

fn u32_at(bytes: &[u8], at: usize) -> u64 {
	u64::from(u32::from_le_bytes([
		bytes[at],
		bytes[at + 1],
		bytes[at + 2],
		bytes[at + 3],
	]))
}

fn to_usize(value: u64) -> usize {
	usize::try_from(value).unwrap_or(usize::MAX)
}

/// One central directory entry.
#[derive(Debug, Clone)]
pub struct Entry {
	pub name: String,
	/// The compression method; `None` for an encrypted entry.
	method: Option<u64>,
	compressed: u64,
	size: u64,
	local: u64,
}

/// The upload on disk, read a slice at a time as the TS reads its `Blob`.
pub struct Archive<'a> {
	file: &'a File,
	size: u64,
}

impl<'a> Archive<'a> {
	pub fn new(file: &'a File) -> Result<Self, ImportError> {
		Ok(Self {
			file,
			size: file.metadata()?.len(),
		})
	}

	/// `bytesAt`: exactly `length` bytes at `start`, or `Invalid ZIP archive`.
	fn bytes_at(&self, start: u64, length: u64) -> Result<Vec<u8>, ImportError> {
		if start.saturating_add(length) > self.size {
			return Err(invalid());
		}
		let mut buffer = vec![0; to_usize(length)];
		self.file.read_exact_at(&mut buffer, start)?;
		Ok(buffer)
	}

	/// `listEntries`: the central directory, validated before anything is inflated.
	pub fn entries(&self) -> Result<Vec<Entry>, ImportError> {
		if self.size < END_RECORD {
			return Err(ImportError::format("This is not a ZIP archive"));
		}

		let tail_length = self.size.min(END_RECORD + MAX_COMMENT);
		let tail_start = self.size - tail_length;
		let tail = self.bytes_at(tail_start, tail_length)?;
		let end = (0..=to_usize(tail_length - END_RECORD))
			.rev()
			.find(|&at| u32_at(&tail, at) == u64::from(SIGNATURE_END))
			.ok_or_else(|| ImportError::format("This is not a ZIP archive"))?;

		let count = u16_at(&tail, end + 10);

		if to_usize(count) > MAX_ENTRIES {
			return Err(ImportError::format(format!(
				"The archive has more than {MAX_ENTRIES} entries"
			)));
		}

		let directory_length = u32_at(&tail, end + 12);
		let directory_start = u32_at(&tail, end + 16);
		let end_at = tail_start + end as u64;

		if u16_at(&tail, end + 4) != 0
			|| u16_at(&tail, end + 6) != 0
			|| u16_at(&tail, end + 8) != count
			|| end_at + END_RECORD + u16_at(&tail, end + 20) != self.size
			|| directory_start + directory_length != end_at
		{
			return Err(invalid());
		}

		let directory = self.bytes_at(directory_start, directory_length)?;
		let length = directory.len();
		let mut entries = Vec::with_capacity(to_usize(count));
		let mut offset = 0;

		for _ in 0..count {
			if offset + 46 > length || u32_at(&directory, offset) != u64::from(SIGNATURE_CENTRAL) {
				return Err(invalid());
			}

			let name_length = to_usize(u16_at(&directory, offset + 28));
			let next = offset
				+ 46
				+ name_length
				+ to_usize(u16_at(&directory, offset + 30))
				+ to_usize(u16_at(&directory, offset + 32));

			if next > length {
				return Err(invalid());
			}

			let encrypted = !u16_at(&directory, offset + 8).is_multiple_of(2);

			entries.push(Entry {
				name: text::decode(&directory[offset + 46..offset + 46 + name_length]).into_owned(),
				method: (!encrypted).then(|| u16_at(&directory, offset + 10)),
				compressed: u32_at(&directory, offset + 20),
				size: u32_at(&directory, offset + 24),
				local: u32_at(&directory, offset + 42),
			});
			offset = next;
		}

		if offset != length {
			return Err(invalid());
		}

		Ok(entries)
	}

	/// `openEntry`: the entry's content, at most `cap` bytes whatever its header declares (`None`:
	/// no cap but the declared size).
	fn open(&self, entry: &Entry, cap: Option<u64>) -> Result<EntryReader<'_>, ImportError> {
		let name = base_name(&entry.name);
		let unreadable =
			|| ImportError::format(format!("“{name}” cannot be read from this archive"));

		if cap.is_some_and(|cap| entry.size > cap) {
			return Err(ImportError::format(format!(
				"“{name}” is too large to import"
			)));
		}

		let method = entry.method.filter(|method| *method == 0 || *method == 8);

		let Some(method) = method else {
			return Err(unreadable());
		};

		if entry.local + 30 > self.size {
			return Err(unreadable());
		}

		let header = self.bytes_at(entry.local, 30)?;

		if u32_at(&header, 0) != u64::from(SIGNATURE_LOCAL) {
			return Err(unreadable());
		}

		let start = entry.local + 30 + u16_at(&header, 26) + u16_at(&header, 28);

		if start + entry.compressed > self.size {
			return Err(invalid());
		}

		if method == 0 && entry.compressed != entry.size {
			return Err(invalid());
		}

		Ok(EntryReader {
			archive: self,
			position: start,
			end: start + entry.compressed,
			inflater: (method == 8).then(Inflater::new),
			inflated: 0,
			size: entry.size,
			cap,
			name: name.to_owned(),
			finished: false,
		})
	}

	/// `readText`: a whole entry as text.
	fn read_text(&self, entry: &Entry, cap: u64) -> Result<String, ImportError> {
		let mut reader = self.open(entry, Some(cap))?;
		let mut bytes = Vec::new();

		while let Some(chunk) = reader.next_chunk()? {
			bytes.extend_from_slice(&chunk);
		}

		Ok(text::decode(&bytes).into_owned())
	}

	/// `head`: the start of an entry as text; empty for an entry that can't be read.
	fn head(&self, entry: &Entry) -> String {
		let Ok(mut reader) = self.open(entry, None) else {
			return String::new();
		};
		let mut bytes = Vec::new();

		while bytes.len() < SNIFF_BYTES {
			match reader.next_chunk() {
				Ok(Some(chunk)) => bytes.extend_from_slice(&chunk),
				Ok(None) => break,
				Err(_) => return String::new(),
			}
		}

		bytes.truncate(SNIFF_BYTES);
		text::decode(&bytes).into_owned()
	}
}

/// raw DEFLATE, one push at a time as `fflate`'s `Inflate` takes it.
struct Inflater {
	stream: Decompress,
	done: bool,
}

impl Inflater {
	fn new() -> Self {
		Self {
			stream: Decompress::new(false),
			done: false,
		}
	}

	/// Inflates `input`, appending to `out`. `last`: no input follows, so the stream must end here.
	/// Data after the end of the stream is ignored, as `fflate` ignores it.
	fn push(&mut self, input: &[u8], last: bool, out: &mut Vec<u8>) -> Result<(), ()> {
		let mut consumed = 0;
		let mut buffer = vec![0_u8; 64 * 1024];

		while !self.done {
			let before_in = self.stream.total_in();
			let before_out = self.stream.total_out();
			let status = self
				.stream
				.decompress(&input[consumed..], &mut buffer, FlushDecompress::None)
				.map_err(|_| ())?;
			let read = to_usize(self.stream.total_in() - before_in);
			let written = to_usize(self.stream.total_out() - before_out);
			consumed += read;
			out.extend_from_slice(&buffer[..written]);

			if status == Status::StreamEnd {
				self.done = true;
			} else if read == 0 && written == 0 {
				break;
			}
		}

		if last && !self.done {
			return Err(());
		}

		Ok(())
	}
}

/// An entry being read: raw for a stored entry, inflated a step at a time otherwise.
struct EntryReader<'a> {
	archive: &'a Archive<'a>,
	position: u64,
	end: u64,
	inflater: Option<Inflater>,
	inflated: u64,
	size: u64,
	cap: Option<u64>,
	name: String,
	finished: bool,
}

impl Chunks for EntryReader<'_> {
	fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, ImportError> {
		if self.finished {
			return Ok(None);
		}

		let Some(inflater) = &mut self.inflater else {
			if self.position >= self.end {
				self.finished = true;
				return Ok(None);
			}
			let length = (self.end - self.position).min(64 * 1024);
			let chunk = self.archive.bytes_at(self.position, length)?;
			self.position += length;
			return Ok(Some(chunk));
		};

		let limit = self.cap.map_or(self.size, |cap| cap.min(self.size));

		loop {
			let mut out = Vec::new();

			if self.position < self.end {
				let length = (self.end - self.position).min(INPUT_STEP as u64);
				let input = self.archive.bytes_at(self.position, length)?;
				self.position += length;
				inflater
					.push(&input, false, &mut out)
					.map_err(|()| invalid())?;
			} else {
				self.finished = true;
				inflater.push(&[], true, &mut out).map_err(|()| invalid())?;
			}

			self.inflated += out.len() as u64;

			// A header that declares less than the content holds fails at once, not at the cap.
			if self.inflated > limit {
				return Err(if self.cap.is_some_and(|cap| self.size > cap) {
					ImportError::format(format!("“{}” is too large to import", self.name))
				} else {
					invalid()
				});
			}

			if self.finished {
				if self.inflated != self.size {
					return Err(invalid());
				}
				return Ok((!out.is_empty()).then_some(out));
			}

			if !out.is_empty() {
				return Ok(Some(out));
			}
		}
	}
}

/// `baseName`.
#[must_use]
pub fn base_name(name: &str) -> &str {
	name.rsplit('/').next().unwrap_or(name)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
	Subscriptions,
	Playlist,
	History,
	HtmlHistory,
}

/// `c` against the lower-case ASCII letter `lower` as a `/iu` regex compares them: by simple case
/// folding, under which the Kelvin sign is a `k`.
fn same_letter(c: char, lower: char) -> bool {
	c.to_ascii_lowercase() == lower || (lower == 'k' && c == '\u{212a}')
}

fn starts_with_ci(text: &str, prefix: &str) -> Option<usize> {
	let mut chars = text.char_indices();

	for wanted in prefix.chars() {
		let (_, c) = chars.next()?;
		if !same_letter(c, wanted) {
			return None;
		}
	}

	Some(chars.next().map_or(text.len(), |(at, _)| at))
}

fn ends_with_ci(text: &str, suffix: &str) -> bool {
	let mut chars = text.chars().rev();

	suffix
		.chars()
		.rev()
		.all(|wanted| chars.next().is_some_and(|c| same_letter(c, wanted)))
}

fn contains_ci(text: &str, needle: &str) -> bool {
	text.char_indices()
		.any(|(at, _)| starts_with_ci(&text[at..], needle).is_some())
}

/// The folder part after `Takeout/` that names YouTube: `/^Takeout\/[^/]*YouTube[^/]*\//iu`.
/// Gives the rest of the path after that folder.
fn after_youtube_folder(name: &str) -> Option<&str> {
	let rest = &name[starts_with_ci(name, "takeout/")?..];
	let (folder, after) = rest.split_once('/')?;

	contains_ci(folder, "youtube").then_some(after)
}

/// `YOUTUBE_HTML`: `/^Takeout\/[^/]*YouTube[^/]*\/[^/]+\/[^/]+\.html$/iu`.
fn is_youtube_html(name: &str) -> bool {
	let Some(rest) = after_youtube_folder(name) else {
		return false;
	};
	let mut parts = rest.split('/');

	match (parts.next(), parts.next(), parts.next()) {
		(Some(folder), Some(file), None) => {
			!folder.is_empty() && ends_with_ci(file, ".html") && file.chars().count() > 5
		}
		_ => false,
	}
}

fn classify(name: &str) -> Option<Kind> {
	let mut parts = name.rsplit('/');
	let file = parts.next().unwrap_or("").to_lowercase();
	let folder = parts.next().unwrap_or("").to_lowercase();

	if file == "subscriptions.csv" && folder == "subscriptions" {
		return Some(Kind::Subscriptions);
	}
	#[expect(
		clippy::case_sensitive_file_extension_comparisons,
		reason = "`file.endsWith('.csv')`: Takeout names its files in lower case"
	)]
	let csv = file.ends_with(".csv");
	if csv && folder == "playlists" {
		return Some(Kind::Playlist);
	}
	if file == "watch-history.json" && folder == "history" {
		return Some(Kind::History);
	}
	if file == "watch-history.html" && folder == "history" {
		return Some(Kind::HtmlHistory);
	}
	if is_youtube_html(name) && file != "search-history.html" {
		return Some(Kind::HtmlHistory);
	}

	None
}

fn from_takeout(entries: &[Entry]) -> bool {
	entries
		.iter()
		.any(|entry| entry.name.starts_with("Takeout/"))
}

/// `sniffable`: the entries worth opening to see what they are.
fn sniffable(entries: &[Entry]) -> Vec<&Entry> {
	let data = entries
		.iter()
		.filter(|entry| ends_with_ci(&entry.name, ".csv") || ends_with_ci(&entry.name, ".json"));
	let takeout = from_takeout(entries);

	data.filter(|entry| !takeout || after_youtube_folder(&entry.name).is_some())
		.take(MAX_SNIFFED)
		.collect()
}

/// The archive's YouTube files, picked by `selectEntries`.
pub struct Selected<'a> {
	subscriptions: Option<&'a Entry>,
	playlists: Vec<&'a Entry>,
	history: Option<&'a Entry>,
	html_history: bool,
}

#[derive(Default)]
struct Found<'a> {
	subscriptions: Vec<&'a Entry>,
	playlist: Vec<&'a Entry>,
	history: Vec<&'a Entry>,
	html_history: Vec<&'a Entry>,
}

impl<'a> Found<'a> {
	fn add(&mut self, kind: Kind, entry: &'a Entry) {
		match kind {
			Kind::Subscriptions => self.subscriptions.push(entry),
			Kind::Playlist => self.playlist.push(entry),
			Kind::History => self.history.push(entry),
			Kind::HtmlHistory => self.html_history.push(entry),
		}
	}

	fn data(&self) -> usize {
		self.subscriptions.len() + self.playlist.len() + self.history.len()
	}
}

/// `selectEntries`: the files to read, ambiguous archives refused before any is read whole.
fn select<'a>(archive: &Archive<'_>, entries: &'a [Entry]) -> Result<Selected<'a>, ImportError> {
	let mut found = Found::default();

	for entry in entries {
		if let Some(kind) = classify(&entry.name) {
			found.add(kind, entry);
		}
	}

	if found.data() == 0 {
		for entry in sniffable(entries) {
			match takeout_kind(&archive.head(entry)) {
				Some(TakeoutKind::Subscriptions) => found.add(Kind::Subscriptions, entry),
				Some(TakeoutKind::Playlist) => found.add(Kind::Playlist, entry),
				Some(TakeoutKind::History) => found.add(Kind::History, entry),
				None => {}
			}
		}
	}

	if found.subscriptions.len() > 1 {
		return Err(ImportError::format(
			"The archive has more than one subscriptions.csv",
		));
	}
	if found.history.len() > 1 {
		return Err(ImportError::format(
			"The archive has more than one watch-history.json",
		));
	}
	if found.playlist.len() > MAX_PLAYLIST_FILES {
		return Err(ImportError::format(format!(
			"The archive has more than {MAX_PLAYLIST_FILES} playlists"
		)));
	}

	let mut names = HashSet::new();
	if !found
		.playlist
		.iter()
		.all(|entry| names.insert(base_name(&entry.name)))
	{
		return Err(ImportError::format(
			"The archive has two playlist files with the same name",
		));
	}

	if found.data() == 0 {
		if !found.html_history.is_empty() {
			return Err(ImportError::format(HTML_HISTORY));
		}

		return Err(ImportError::of_kind(
			FormatKind::NoTakeoutData {
				from_takeout: from_takeout(entries),
			},
			"No YouTube data found in this archive. Choose “YouTube and YouTube Music” when you export from Google Takeout",
		));
	}

	Ok(Selected {
		subscriptions: found.subscriptions.first().copied(),
		playlists: found.playlist,
		history: found.history.first().copied(),
		html_history: !found.html_history.is_empty(),
	})
}

/// `readTakeoutZip`'s answer: the CSVs as text, the history as a stream.
pub struct TakeoutArchive<'a> {
	pub subscriptions: Option<String>,
	pub playlists: Vec<(String, String)>,
	pub history: Option<Box<dyn Chunks + 'a>>,
	pub html_history: bool,
}

/// `readTakeoutZip`.
pub fn read_takeout<'a>(
	archive: &'a Archive<'a>,
	entries: &'a [Entry],
) -> Result<TakeoutArchive<'a>, ImportError> {
	let wanted = select(archive, entries)?;
	let subscriptions = match wanted.subscriptions {
		Some(entry) => Some(archive.read_text(entry, FILE_LIMIT)?),
		None => None,
	};

	let mut playlists = Vec::new();
	let mut playlist_bytes = 0_u64;

	for entry in wanted.playlists {
		let csv = archive.read_text(entry, FILE_LIMIT)?;
		playlist_bytes += csv.len() as u64;

		if playlist_bytes > BATCH_LIMIT {
			return Err(ImportError::format(
				"The playlist files in the archive are too large",
			));
		}

		playlists.push((base_name(&entry.name).to_owned(), csv));
	}

	let history = match wanted.history {
		Some(entry) => Some(Box::new(archive.open(entry, Some(HISTORY_LIMIT))?) as Box<dyn Chunks>),
		None => None,
	};

	Ok(TakeoutArchive {
		subscriptions,
		playlists,
		history,
		html_history: wanted.html_history,
	})
}

/// The upload itself as a stream of chunks (`BunFile.stream()`).
pub struct FileChunks<'a> {
	pub file: &'a File,
	pub position: u64,
}

impl Chunks for FileChunks<'_> {
	fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, ImportError> {
		let mut buffer = vec![0; 64 * 1024];
		let read = self.file.read_at(&mut buffer, self.position)?;

		if read == 0 {
			return Ok(None);
		}

		buffer.truncate(read);
		self.position += read as u64;
		Ok(Some(buffer))
	}
}

/// `MAX_DATABASE_SIZE`: `BODY_LIMITS.history * 4`.
const MAX_DATABASE_SIZE: u64 = HISTORY_LIMIT * 4;
const NEWPIPE_MAX_ENTRIES: u64 = 50;

fn newpipe_invalid() -> ImportError {
	ImportError::format("Invalid NewPipe ZIP export")
}

fn newpipe_too_large() -> ImportError {
	ImportError::format("NewPipe database exceeds the decompression limit")
}

/// `extractNewPipeDatabase`: `newpipe.db` out of a `NewPipe` export; nothing else is inflated.
pub fn extract_newpipe_database(bytes: &[u8]) -> Result<Vec<u8>, ImportError> {
	extract_newpipe_database_capped(bytes, MAX_DATABASE_SIZE)
}

fn extract_newpipe_database_capped(bytes: &[u8], cap: u64) -> Result<Vec<u8>, ImportError> {
	let length = bytes.len();
	let lowest = length.saturating_sub(65_557);
	let end = (lowest..=length.checked_sub(22).ok_or_else(newpipe_invalid)?)
		.rev()
		.find(|&at| u32_at(bytes, at) == u64::from(SIGNATURE_END))
		.ok_or_else(newpipe_invalid)?;

	let count = u16_at(bytes, end + 10);

	if count > NEWPIPE_MAX_ENTRIES {
		return Err(ImportError::format("NewPipe ZIP has more than 50 entries"));
	}

	if u16_at(bytes, end + 4) != 0
		|| u16_at(bytes, end + 6) != 0
		|| u16_at(bytes, end + 8) != count
		|| end as u64 + 22 + u16_at(bytes, end + 20) != length as u64
	{
		return Err(newpipe_invalid());
	}

	let mut offset = u32_at(bytes, end + 16);
	let directory_end = offset + u32_at(bytes, end + 12);
	let end_u = end as u64;

	if directory_end != end_u {
		return Err(newpipe_invalid());
	}

	let mut database: Option<(u64, u64, u64, u64)> = None;

	for _ in 0..count {
		if offset + 46 > end_u || u32_at(bytes, to_usize(offset)) != u64::from(SIGNATURE_CENTRAL) {
			return Err(newpipe_invalid());
		}

		let at = to_usize(offset);
		let name_length = u16_at(bytes, at + 28);
		let next = offset + 46 + name_length + u16_at(bytes, at + 30) + u16_at(bytes, at + 32);

		if next > end_u {
			return Err(newpipe_invalid());
		}

		let name = text::decode(&bytes[at + 46..at + 46 + to_usize(name_length)]);

		if name == "newpipe.db" {
			if database.is_some() {
				return Err(newpipe_invalid());
			}
			database = Some(newpipe_header(bytes, at, end, cap)?);
		}

		offset = next;
	}

	if offset != directory_end {
		return Err(newpipe_invalid());
	}

	let Some((start, compressed, size, method)) = database else {
		return Err(ImportError::of_kind(
			FormatKind::MissingNewPipe,
			"NewPipe ZIP must contain one newpipe.db entry",
		));
	};

	let (start, stop) = (to_usize(start), to_usize(start + compressed));

	if method == 0 {
		if compressed > cap || compressed != size {
			return Err(newpipe_invalid());
		}
		return Ok(bytes[start..stop].to_vec());
	}

	let mut inflater = Inflater::new();
	let mut output = Vec::new();
	let mut position = start;

	while position < stop {
		let next = (position + 1024).min(stop);
		inflater
			.push(&bytes[position..next], next == stop, &mut output)
			.map_err(|()| newpipe_invalid())?;

		if output.len() as u64 > cap {
			return Err(newpipe_too_large());
		}

		position = next;
	}

	if output.len() as u64 != size {
		return Err(newpipe_invalid());
	}

	Ok(output)
}

/// `readDatabaseHeader`: where the database's data starts, its sizes and its method.
fn newpipe_header(
	bytes: &[u8],
	offset: usize,
	end: usize,
	cap: u64,
) -> Result<(u64, u64, u64, u64), ImportError> {
	let size = u32_at(bytes, offset + 24);

	if size > cap {
		return Err(newpipe_too_large());
	}

	let method = u16_at(bytes, offset + 10);
	let local = u32_at(bytes, offset + 42);

	if !u16_at(bytes, offset + 8).is_multiple_of(2)
		|| (method != 0 && method != 8)
		|| local + 30 > offset as u64
		|| u32_at(bytes, to_usize(local)) != u64::from(SIGNATURE_LOCAL)
	{
		return Err(newpipe_invalid());
	}

	let local = to_usize(local);

	if u32_at(bytes, local + 22) > cap {
		return Err(newpipe_too_large());
	}

	let start = local as u64 + 30 + u16_at(bytes, local + 26) + u16_at(bytes, local + 28);
	let compressed = u32_at(bytes, offset + 20);

	if start + compressed > u32_at(bytes, end + 16) {
		return Err(newpipe_invalid());
	}

	Ok((start, compressed, size, method))
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn matches_the_takeout_paths() {
		assert_eq!(
			classify("Takeout/YouTube and YouTube Music/subscriptions/subscriptions.csv"),
			Some(Kind::Subscriptions)
		);
		assert_eq!(classify("x/Playlists/Mix-videos.CSV"), Some(Kind::Playlist));
		assert_eq!(
			classify("Takeout/YouTube und YouTube Music/Verlauf/Wiedergabeverlauf.html"),
			Some(Kind::HtmlHistory)
		);
		assert_eq!(
			classify("Takeout/YouTube/Verlauf/search-history.html"),
			None
		);
		assert_eq!(
			classify("Ta\u{212a}eout/youtube/a/b.HTML"),
			Some(Kind::HtmlHistory)
		);
		assert_eq!(classify("Takeout/YouTube/a/.html"), None);
		assert_eq!(classify("Takeout/Other/a/b.html"), None);
	}
}
