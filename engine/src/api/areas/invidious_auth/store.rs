//! The reads only the Invidious routes make. Writes, heads and the viewer are `api:library`'s
//! ([`crate::api::areas::library::store`]) and `api:subscriptions`'s, shared as they are in Bun.
//!
//! Each statement filters and orders as drizzle's does (copied from its `toSQL()`), but selects
//! only the columns the Invidious documents print: the rows, and so the answers, are the same.

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OptionalExtension as _, Row, params};

use crate::api::HttpError;
use crate::api::json::JsNumber;

/// Milliseconds as drizzle's `timestamp_ms` reads them into a `Date`.
fn ms(value: ValueRef<'_>) -> Option<i64> {
	match value {
		ValueRef::Integer(ms) => Some(ms),
		#[expect(
			clippy::cast_possible_truncation,
			reason = "a Date's time value is the number truncated, as TimeClip does"
		)]
		ValueRef::Real(ms) if ms.is_finite() => Some(ms.trunc() as i64),
		_ => None,
	}
}

/// drizzle's `{ mode: 'boolean' }`: `Number(value) === 1`.
fn flag(value: ValueRef<'_>) -> bool {
	match value {
		ValueRef::Integer(number) => number == 1,
		ValueRef::Real(number) => (number - 1.0).abs() < f64::EPSILON,
		_ => false,
	}
}

/// What `playlistEntry` prints of a `PlaylistVideoRow`.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
	pub video_id: String,
	pub rank: String,
	pub title: Option<String>,
	pub channel_id: Option<String>,
	pub channel_title: Option<String>,
	pub duration: Option<JsNumber>,
	pub kind: String,
	pub started_at: Option<i64>,
}

impl Entry {
	fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
		Ok(Self {
			video_id: row.get(0)?,
			rank: row.get(1)?,
			title: row.get(2)?,
			channel_id: row.get(3)?,
			channel_title: row.get(4)?,
			duration: JsNumber::from_sql(row.get_ref(5)?),
			kind: row.get(6)?,
			started_at: ms(row.get_ref(7)?),
		})
	}
}

/// `entrySelect(db)`'s joins, for the columns [`Entry`] reads.
const ENTRY_SELECT: &str = r#"select "playlist_videos"."videoId", "playlist_videos"."rank", "videos"."title", "videos"."channelId", "channels"."title", "videos"."duration", "videos"."type", "videos"."startedAt" from "playlist_videos" inner join "videos" on "videos"."id" = "playlist_videos"."videoId" left join "channels" on "channels"."id" = "videos"."channelId""#;

/// `listPlaylistEntries(playlistId, { offset, limit })`: `limit` entries (at most 1000, as
/// `MAX_LIMIT`) from the `offset`-th, in playlist order. drizzle asks for one more row, which only
/// the cursor reads; so does this, and drops it.
pub fn entries(
	connection: &Connection,
	playlist_id: &str,
	offset: i64,
	limit: i64,
) -> Result<Vec<Entry>, HttpError> {
	let size = limit.clamp(0, 1000);
	let sql = format!(
		r#"{ENTRY_SELECT} where "playlist_videos"."playlistId" = ? order by "playlist_videos"."rank" asc, "playlist_videos"."videoId" asc limit ? offset ?"#
	);
	let mut entries = connection
		.prepare_cached(&sql)?
		.query_map(params![playlist_id, size + 1, offset], Entry::from_row)?
		.collect::<rusqlite::Result<Vec<_>>>()?;

	entries.truncate(usize::try_from(size).unwrap_or(0));

	Ok(entries)
}

/// `listPlaylistEntries(…).entries.map(({ videoId }) => videoId)`, for the history.
pub fn entry_ids(
	connection: &Connection,
	playlist_id: &str,
	offset: i64,
	limit: i64,
) -> Result<Vec<String>, HttpError> {
	let size = limit.clamp(0, 1000);
	let mut ids = connection
		.prepare_cached(r#"select "playlist_videos"."videoId" from "playlist_videos" inner join "videos" on "videos"."id" = "playlist_videos"."videoId" where "playlist_videos"."playlistId" = ? order by "playlist_videos"."rank" asc, "playlist_videos"."videoId" asc limit ? offset ?"#)?
		.query_map(params![playlist_id, size + 1, offset], |row| row.get(0))?
		.collect::<rusqlite::Result<Vec<String>>>()?;

	ids.truncate(usize::try_from(size).unwrap_or(0));

	Ok(ids)
}

/// `readPlaylistEntry(playlistId, videoId)`.
pub fn entry(
	connection: &Connection,
	playlist_id: &str,
	video_id: &str,
) -> Result<Option<Entry>, HttpError> {
	let sql = format!(
		r#"{ENTRY_SELECT} where (("playlist_videos"."playlistId" = ?) and ("playlist_videos"."videoId" = ?))"#
	);

	Ok(connection
		.prepare_cached(&sql)?
		.query_row(params![playlist_id, video_id], Entry::from_row)
		.optional()?)
}

/// `entryIndex`: the entries above a rank, the Invidious `index` of the entry holding it.
pub fn entry_index(
	connection: &Connection,
	playlist_id: &str,
	rank: &str,
) -> Result<i64, HttpError> {
	Ok(connection
		.prepare_cached(r#"select count(*) from "playlist_videos" where (("playlist_videos"."playlistId" = ?) and ("playlist_videos"."rank" < ?))"#)?
		.query_row(params![playlist_id, rank], |row| row.get(0))?)
}

/// `entryVideoId`: the video at a rank, `None` when no entry has it.
pub fn entry_video_id(
	connection: &Connection,
	playlist_id: &str,
	rank: &str,
) -> Result<Option<String>, HttpError> {
	Ok(connection
		.prepare_cached(r#"select "videoId" from "playlist_videos" where (("playlist_videos"."playlistId" = ?) and ("playlist_videos"."rank" = ?))"#)?
		.query_row(params![playlist_id, rank], |row| row.get(0))
		.optional()?)
}

/// What `invidiousPlaylist` prints of a `PlaylistHead`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
	pub id: String,
	pub title: String,
	pub description: String,
	pub privacy: String,
	pub video_count: i64,
	pub updated_at: i64,
	pub author: String,
}

impl From<crate::api::areas::library::store::Head> for Head {
	fn from(head: crate::api::areas::library::store::Head) -> Self {
		Self {
			id: head.id,
			title: head.title,
			description: head.description,
			privacy: head.privacy,
			video_count: head.video_count,
			updated_at: head.updated_at,
			author: head.author,
		}
	}
}

/// `listPlaylists(user)`: the user's playlists but History, oldest first.
pub fn playlists(connection: &Connection, user_id: &str) -> Result<Vec<Head>, HttpError> {
	Ok(connection
		.prepare_cached(r#"select "playlists"."id", "playlists"."title", "playlists"."description", "playlists"."privacy", "playlists"."videoCount", "playlists"."updatedAt", coalesce("users"."displayName", "users"."username") from "playlists" inner join "users" on "users"."id" = "playlists"."userId" where (("playlists"."userId" = ?) and ("playlists"."kind" IS NOT 'history')) order by "playlists"."createdAt""#)?
		.query_map([user_id], |row| {
			Ok(Head {
				id: row.get(0)?,
				title: row.get(1)?,
				description: row.get(2)?,
				privacy: row.get(3)?,
				video_count: row.get(4)?,
				updated_at: ms(row.get_ref(5)?).unwrap_or(0),
				author: row.get(6)?,
			})
		})?
		.collect::<rusqlite::Result<Vec<_>>>()?)
}

/// What `channelVideo` prints of a subscription video (`fromDbRow`).
#[derive(Debug, Clone, PartialEq)]
pub struct FeedVideo {
	pub id: String,
	pub title: Option<String>,
	pub channel_id: Option<String>,
	pub duration: Option<JsNumber>,
	pub views: Option<JsNumber>,
	pub kind: String,
	pub published_at: Option<i64>,
	pub scheduled_at: Option<i64>,
	pub started_at: Option<i64>,
	pub members_only: bool,
	/// The joined channel's id and title, when the row exists.
	pub channel: Option<(String, Option<String>)>,
}

/// `subscriptionVideosQuery(user, { types: ['video'], since, limit, offset, hidden: 'exclude' })`:
/// `limit + 1` rows, as drizzle asks; the caller keeps `limit`. Bun also joins the viewer's history
/// for positions, which the Invidious feed never prints; a left join on its primary key adds no
/// row, so it is left out here.
pub fn feed(
	connection: &Connection,
	user_id: &str,
	since_ms: i64,
	limit: i64,
	offset: i64,
) -> Result<Vec<FeedVideo>, HttpError> {
	Ok(connection
		.prepare_cached(r#"select "videos"."id", "videos"."channelId", "videos"."title", "videos"."duration", "videos"."views", "videos"."type", "videos"."publishedAt", "videos"."scheduledAt", "videos"."startedAt", "videos"."membersOnly", "channels"."id", "channels"."title" from "subscriptions" inner join "videos" on "videos"."channelId" = "subscriptions"."channelId" left join "channels" on "channels"."id" = "videos"."channelId" where (("subscriptions"."userId" = ?) and ("videos"."type" in (?)) and ("videos"."membersOnly" = ?) and ("videos"."unavailable" = ?) and ("videos"."publishedAt" >= ?) and (not exists (select 1 from "hidden_videos" where (("hidden_videos"."userId" = ?) and ("hidden_videos"."videoId" = "videos"."id")))) and (not exists (select 1 from "hidden_channels" where (("hidden_channels"."userId" = ?) and ("hidden_channels"."channelId" = "videos"."channelId"))))) order by "videos"."publishedAt" desc, "videos"."id" desc limit ? offset ?"#)?
		.query_map(
			params![user_id, "video", 0, 0, since_ms, user_id, user_id, limit + 1, offset],
			|row| {
				let channel_id: Option<String> = row.get(10)?;

				Ok(FeedVideo {
					id: row.get(0)?,
					channel_id: row.get(1)?,
					title: row.get(2)?,
					duration: JsNumber::from_sql(row.get_ref(3)?),
					views: JsNumber::from_sql(row.get_ref(4)?),
					kind: row.get(5)?,
					published_at: ms(row.get_ref(6)?),
					scheduled_at: ms(row.get_ref(7)?),
					started_at: ms(row.get_ref(8)?),
					members_only: flag(row.get_ref(9)?),
					channel: match channel_id {
						Some(id) => Some((id, row.get(11)?)),
						None => None,
					},
				})
			},
		)?
		.collect::<rusqlite::Result<Vec<_>>>()?)
}
