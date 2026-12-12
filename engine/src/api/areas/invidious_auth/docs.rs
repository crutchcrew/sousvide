//! The Invidious documents, in the TS objects' key order: `invidiousPlaylist` and `playlistEntry`
//! (`features/library/server/playlist.invidious.ts`), `channelVideo` (`feed.invidious.ts`),
//! `videoThumbnails` (`server/invidious/urls.ts`) and `relativeDate`. Their shapes are the arktype
//! contracts in `server/invidious/contracts/` (`auth-playlist.ts`, `auth-feed.ts`), which the
//! differential script checks every answer against.

use serde::Serialize;

use super::store::{Entry, FeedVideo, Head};
use crate::api::HttpError;
use crate::api::json::JsNumber;
use crate::auth::media_url::MediaUrls;

/// `build_thumbnails` at upstream 57cc097: quality, file name, width, height.
const THUMBNAILS: [(&str, &str, u32, u32); 9] = [
	("maxres", "maxres", 1280, 720),
	("maxresdefault", "maxresdefault", 1280, 720),
	("sddefault", "sddefault", 640, 480),
	("high", "hqdefault", 480, 360),
	("medium", "mqdefault", 320, 180),
	("default", "default", 120, 90),
	("start", "1", 120, 90),
	("middle", "2", 120, 90),
	("end", "3", 120, 90),
];

/// One of `videoThumbnails`.
#[derive(Debug, Serialize)]
pub struct Thumbnail {
	quality: &'static str,
	url: String,
	width: u32,
	height: u32,
}

/// What signs the links of a document: the signer, the origin and the time.
#[derive(Clone, Copy)]
pub struct Links<'a> {
	pub urls: &'a MediaUrls,
	pub origin: &'a str,
	pub now_s: i64,
}

/// `videoThumbnails(origin, id, now)`: the nine sizes, each signed (`auxUrl`).
pub fn video_thumbnails(links: Links<'_>, video_id: &str) -> Result<Vec<Thumbnail>, HttpError> {
	THUMBNAILS
		.iter()
		.map(|&(quality, name, width, height)| {
			Ok(Thumbnail {
				quality,
				url: links
					.urls
					.aux_url(
						links.origin,
						&format!("/vi/{video_id}/{name}.jpg"),
						links.now_s,
					)
					.map_err(HttpError::internal)?,
				width,
				height,
			})
		})
		.collect()
}

/// `indexId(rank)`: the rank's UTF-8 bytes in uppercase hex.
#[must_use]
pub fn index_id(rank: &str) -> String {
	const HEX: &[u8; 16] = b"0123456789ABCDEF";
	let mut out = String::with_capacity(rank.len() * 2);

	for byte in rank.bytes() {
		out.push(char::from(HEX[usize::from(byte >> 4)]));
		out.push(char::from(HEX[usize::from(byte & 0xF)]));
	}

	out
}

/// `parseIndexId`: the rank an `indexId` names (`/^(?:[0-9A-F]{2})+$/i`, then `TextDecoder`, which
/// reads invalid UTF-8 as U+FFFD); `None` for anything else.
#[must_use]
pub fn parse_index_id(value: &str) -> Option<String> {
	let bytes = value.as_bytes();

	if bytes.is_empty()
		|| !bytes.len().is_multiple_of(2)
		|| !bytes.iter().all(u8::is_ascii_hexdigit)
	{
		return None;
	}

	let decoded: Option<Vec<u8>> = bytes
		.chunks(2)
		.map(|pair| {
			std::str::from_utf8(pair)
				.ok()
				.and_then(|hex| u8::from_str_radix(hex, 16).ok())
		})
		.collect();

	Some(String::from_utf8_lossy(&decoded?).into_owned())
}

/// `PRIVACY`: the stored privacy as upstream capitalises it.
fn privacy_label(privacy: &str) -> &'static str {
	match privacy {
		"public" => "Public",
		"unlisted" => "Unlisted",
		_ => "Private",
	}
}

/// `parsePrivacy`: one of the three, in any case (`toLowerCase`); `None` for anything else, absent
/// included.
#[must_use]
pub fn parse_privacy(value: Option<&str>) -> Option<&'static str> {
	let lower = value?.to_lowercase();

	["public", "unlisted", "private"]
		.into_iter()
		.find(|key| *key == lower)
}

/// `cleanTitle`: no angle brackets, and the first 150 UTF-16 code units. A cut through a surrogate
/// pair leaves its high half, which reaches SQLite as U+FFFD (`bun:sqlite` writes UTF-8).
#[must_use]
pub fn clean_title(value: &str) -> String {
	let mut out = String::new();
	let mut units = 0;

	for c in value.chars().filter(|c| *c != '<' && *c != '>') {
		let width = c.len_utf16();

		if units + width > 150 {
			if units < 150 {
				out.push('\u{FFFD}');
			}

			break;
		}

		units += width;
		out.push(c);
	}

	out
}

/// `escapeHtml`.
fn escape_html(text: &str) -> String {
	let mut out = String::with_capacity(text.len());

	for c in text.chars() {
		match c {
			'&' => out.push_str("&amp;"),
			'<' => out.push_str("&lt;"),
			'>' => out.push_str("&gt;"),
			'"' => out.push_str("&quot;"),
			'\'' => out.push_str("&#39;"),
			_ => out.push(c),
		}
	}

	out
}

/// `playlistVideoContract`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistVideo {
	#[serde(rename = "type")]
	kind: &'static str,
	title: String,
	video_id: String,
	author: String,
	author_id: String,
	author_url: String,
	video_thumbnails: Vec<Thumbnail>,
	index: i64,
	index_id: String,
	length_seconds: JsNumber,
	live_now: bool,
}

/// `liveNow`: a livestream or a station that has started.
fn live_now(kind: &str, started_at: Option<i64>) -> bool {
	matches!(kind, "livestream" | "station") && started_at.is_some()
}

/// `playlistEntry(entry, index, origin)`.
pub fn playlist_entry(
	links: Links<'_>,
	entry: Entry,
	index: i64,
) -> Result<PlaylistVideo, HttpError> {
	let author_id = entry.channel_id.unwrap_or_default();

	Ok(PlaylistVideo {
		kind: "video",
		title: entry.title.unwrap_or_default(),
		video_thumbnails: video_thumbnails(links, &entry.video_id)?,
		video_id: entry.video_id,
		author: entry.channel_title.unwrap_or_default(),
		author_url: format!("/channel/{author_id}"),
		author_id,
		index,
		index_id: index_id(&entry.rank),
		length_seconds: entry.duration.unwrap_or(JsNumber::Int(0)),
		live_now: live_now(&entry.kind, entry.started_at),
	})
}

/// `invidiousPlaylistContract`.
#[derive(Debug, Serialize)]
#[expect(
	clippy::struct_field_names,
	reason = "the field is upstream's `playlistId`"
)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
	#[serde(rename = "type")]
	kind: &'static str,
	title: String,
	playlist_id: String,
	author: String,
	author_id: Option<String>,
	author_url: Option<String>,
	author_thumbnails: [(); 0],
	description: String,
	description_html: String,
	video_count: i64,
	view_count: i64,
	updated: i64,
	is_listed: bool,
	privacy: &'static str,
	videos: Vec<PlaylistVideo>,
}

/// `invidiousPlaylist(head, { entries, offset }, origin)`: the entries are numbered from `offset`.
pub fn playlist(
	links: Links<'_>,
	head: Head,
	entries: Vec<Entry>,
	offset: i64,
) -> Result<Playlist, HttpError> {
	let videos = entries
		.into_iter()
		.zip(offset..)
		.map(|(entry, index)| playlist_entry(links, entry, index))
		.collect::<Result<Vec<_>, _>>()?;

	Ok(Playlist {
		kind: "invidiousPlaylist",
		description_html: escape_html(&head.description),
		is_listed: head.privacy == "public",
		privacy: privacy_label(&head.privacy),
		title: head.title,
		playlist_id: head.id,
		author: head.author,
		author_id: None,
		author_url: None,
		author_thumbnails: [],
		description: head.description,
		video_count: head.video_count,
		view_count: 0,
		updated: head.updated_at.div_euclid(1000),
		videos,
	})
}

/// `relativeDate(epochSeconds, nowMs)`: the largest whole unit, in English (upstream's
/// `recode_date`).
#[must_use]
pub fn relative_date(epoch_seconds: i64, now_ms: i64) -> String {
	const SPANS: [(&str, i64); 7] = [
		("year", 31_536_000),
		("month", 2_592_000),
		("week", 604_800),
		("day", 86_400),
		("hour", 3600),
		("minute", 60),
		("second", 1),
	];

	let elapsed = (now_ms.div_euclid(1000) - epoch_seconds).max(0);
	let (name, size) = SPANS
		.into_iter()
		.find(|(_, span)| elapsed >= *span)
		.unwrap_or(("second", 1));
	let count = elapsed / size;
	let plural = if count == 1 { "" } else { "s" };

	format!("{count} {name}{plural} ago")
}

/// `channelVideoContract`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelVideo {
	#[serde(rename = "type")]
	kind: &'static str,
	title: String,
	video_id: String,
	video_thumbnails: Vec<Thumbnail>,
	length_seconds: JsNumber,
	author: String,
	author_id: String,
	author_url: String,
	published: i64,
	published_text: String,
	view_count: JsNumber,
	live_now: bool,
	premium: bool,
	is_upcoming: bool,
}

/// `channelVideo(fromDbRow(video, channel), origin, now)`.
pub fn channel_video(
	links: Links<'_>,
	video: FeedVideo,
	now_ms: i64,
) -> Result<ChannelVideo, HttpError> {
	let (channel_id, author) = match video.channel {
		Some((id, title)) => (Some(id), title.unwrap_or_default()),
		None => (video.channel_id, String::new()),
	};
	let author_id = channel_id.unwrap_or_default();
	let published = video.published_at.unwrap_or(0).div_euclid(1000);

	Ok(ChannelVideo {
		kind: "shortVideo",
		title: video.title.unwrap_or_default(),
		video_thumbnails: video_thumbnails(links, &video.id)?,
		video_id: video.id,
		length_seconds: video.duration.unwrap_or(JsNumber::Int(0)),
		author,
		author_url: format!("/channel/{author_id}"),
		author_id,
		published,
		published_text: relative_date(published, now_ms),
		view_count: video.views.unwrap_or(JsNumber::Int(0)),
		live_now: live_now(&video.kind, video.started_at),
		premium: video.members_only,
		is_upcoming: video.scheduled_at.is_some() && video.started_at.is_none(),
	})
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn index_ids_round_trip() {
		assert_eq!(index_id("a0"), "6130");
		assert_eq!(index_id("b0Z"), "62305A");
		assert_eq!(parse_index_id("6130").as_deref(), Some("a0"));
		assert_eq!(parse_index_id("62305a").as_deref(), Some("b0Z"));
		assert_eq!(parse_index_id("613"), None);
		assert_eq!(parse_index_id(""), None);
		assert_eq!(parse_index_id("zz"), None);
		// `TextDecoder` reads a stray byte as U+FFFD
		assert_eq!(parse_index_id("FF41").as_deref(), Some("\u{FFFD}A"));
	}

	#[test]
	fn privacy_reads_any_case() {
		assert_eq!(parse_privacy(Some("PUBLIC")), Some("public"));
		assert_eq!(parse_privacy(Some("Unlisted")), Some("unlisted"));
		assert_eq!(parse_privacy(Some("secret")), None);
		assert_eq!(parse_privacy(None), None);
		assert_eq!(privacy_label("unlisted"), "Unlisted");
	}

	#[test]
	fn titles_are_cleaned_as_upstream_cuts_them() {
		assert_eq!(clean_title("<b>bold</b>"), "bbold/b");
		assert_eq!(clean_title(&"x".repeat(200)).len(), 150);
		// 149 units, then an emoji of two: its high half is left, as U+FFFD
		let cut = clean_title(&format!("{}😀", "x".repeat(149)));
		assert!(cut.ends_with('\u{FFFD}'));
		assert_eq!(cut.encode_utf16().count(), 150);
		let whole = clean_title(&format!("{}😀", "x".repeat(148)));
		assert!(whole.ends_with('😀'));
	}

	#[test]
	fn relative_dates_take_the_largest_unit() {
		let now = 1_700_000_000_000;
		let now_s = now / 1000;
		assert_eq!(relative_date(now_s, now), "0 seconds ago");
		assert_eq!(relative_date(now_s - 1, now), "1 second ago");
		assert_eq!(relative_date(now_s - 3600, now), "1 hour ago");
		assert_eq!(relative_date(now_s - 3 * 86_400, now), "3 days ago");
		assert_eq!(relative_date(now_s - 40 * 86_400, now), "1 month ago");
		assert_eq!(relative_date(now_s + 50, now), "0 seconds ago");
	}

	#[test]
	fn html_is_escaped() {
		assert_eq!(
			escape_html(r#"<a href="x">Tom & 'Jerry'</a>"#),
			"&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;"
		);
	}
}
