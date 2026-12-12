//! The library's SQL: every statement is the one drizzle (or the app's raw `sql`) sends, copied
//! from its query log, so both processes read and write the same rows the same way, triggers
//! included (`playlist_videos_insert`/`_delete` keep `videoCount` and `updatedAt`, and
//! `liked_videos_*` keep the ratings in step with `LL`). Writers take the transaction they run in.
//!
//! Ports `features/library/server/{library,playlist,playlist-entries,ratings}.ts`, the read half
//! of `server/library.ts` (`getVideoState`) and `invalidateRecommendationPool`'s database part.

use rusqlite::types::{Value, ValueRef};
use rusqlite::{Connection, OptionalExtension as _, Row, params};

use super::rank;
use crate::api::HttpError;
use crate::api::json::JsNumber;

/// The viewer a request writes for: the user's id and the two preferences the library obeys.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Viewer {
	pub id: String,
	/// `preferences.watchHistory`.
	pub watch_history: bool,
	/// `preferences.savePlayerPosition`.
	pub save_position: bool,
}

impl Viewer {
	/// `tracksProgress`: positions are shown only with both on.
	#[must_use]
	pub fn tracks_progress(&self) -> bool {
		self.watch_history && self.save_position
	}

	/// `systemPlaylistId(id, kind)`.
	#[must_use]
	pub fn system_id(&self, kind: Kind) -> String {
		format!("{}{}", kind.prefix(), self.id)
	}
}

/// A system playlist (`PLAYLIST_KINDS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
	WatchLater,
	Liked,
	History,
}

impl Kind {
	#[must_use]
	pub fn prefix(self) -> &'static str {
		match self {
			Self::WatchLater => "WL",
			Self::Liked => "LL",
			Self::History => "HL",
		}
	}

	#[must_use]
	pub fn from_column(kind: Option<&str>) -> Option<Self> {
		match kind? {
			"watch_later" => Some(Self::WatchLater),
			"liked" => Some(Self::Liked),
			"history" => Some(Self::History),
			_ => None,
		}
	}
}

/// JavaScript truthiness of a JSON value.
fn truthy(value: &serde_json::Value) -> bool {
	match value {
		serde_json::Value::Null => false,
		serde_json::Value::Bool(flag) => *flag,
		serde_json::Value::Number(number) => number.as_f64().is_some_and(|n| n != 0.0),
		serde_json::Value::String(text) => !text.is_empty(),
		serde_json::Value::Array(_) | serde_json::Value::Object(_) => true,
	}
}

/// The viewer's preferences, read fresh (`toUser`: the stored keys over `DEFAULT_PREFERENCES`, where
/// both are `true`). Bun reads them from its user cache, which every Bun write to `users` clears, and
/// which the engine's writes clear through the `user` event, so the two agree.
pub fn viewer(connection: &Connection, user_id: &str) -> Result<Viewer, HttpError> {
	let stored: Option<String> = connection
		.prepare_cached(r#"select "preferences" from "users" where "users"."id" = ?"#)?
		.query_row([user_id], |row| row.get(0))
		.optional()?;
	let preferences = stored
		.and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
		.unwrap_or(serde_json::Value::Null);
	let flag = |key: &str| preferences.get(key).is_none_or(truthy);

	Ok(Viewer {
		id: user_id.to_owned(),
		watch_history: flag("watchHistory"),
		save_position: flag("savePlayerPosition"),
	})
}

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

/// `PlaylistHead`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
	pub id: String,
	pub user_id: String,
	pub kind: Option<String>,
	pub title: String,
	pub description: String,
	pub privacy: String,
	pub video_count: i64,
	pub updated_at: i64,
	pub author: String,
}

impl Head {
	#[must_use]
	pub fn kind(&self) -> Option<Kind> {
		Kind::from_column(self.kind.as_deref())
	}

	/// `playlistAlias(head, viewerId)`: `WL`, `LL` or `HL` for the viewer's own system playlists.
	#[must_use]
	pub fn alias(&self, viewer_id: &str) -> String {
		match self.kind() {
			Some(kind) if self.user_id == viewer_id => kind.prefix().to_owned(),
			_ => self.id.clone(),
		}
	}

	fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
		Ok(Self {
			id: row.get(0)?,
			user_id: row.get(1)?,
			kind: row.get(2)?,
			title: row.get(3)?,
			description: row.get(4)?,
			privacy: row.get(5)?,
			video_count: row.get(6)?,
			updated_at: ms(row.get_ref(7)?).unwrap_or(0),
			author: row.get(8)?,
		})
	}
}

/// `readPlaylistHead`.
pub fn read_head(connection: &Connection, id: &str) -> Result<Option<Head>, HttpError> {
	Ok(connection
		.prepare_cached(r#"select "playlists"."id", "playlists"."userId", "playlists"."kind", "playlists"."title", "playlists"."description", "playlists"."privacy", "playlists"."videoCount", "playlists"."updatedAt", coalesce("users"."displayName", "users"."username") from "playlists" inner join "users" on "users"."id" = "playlists"."userId" where "playlists"."id" = ?"#)?
		.query_row([id], Head::from_row)
		.optional()?)
}

/// `listPlaylists(user, { history: true })`: every playlist of the user, oldest first, with the id
/// of its top video.
pub fn list_heads(
	connection: &Connection,
	user_id: &str,
) -> Result<Vec<(Head, Option<String>)>, HttpError> {
	let rows = connection
		.prepare_cached(r#"select "playlists"."id", "playlists"."userId", "playlists"."kind", "playlists"."title", "playlists"."description", "playlists"."privacy", "playlists"."videoCount", "playlists"."updatedAt", coalesce("users"."displayName", "users"."username"), ((select "videoId" from "playlist_videos" where "playlist_videos"."playlistId" = "playlists"."id" order by "playlist_videos"."rank" asc, "playlist_videos"."videoId" asc limit ?)) from "playlists" inner join "users" on "users"."id" = "playlists"."userId" where "playlists"."userId" = ? order by "playlists"."createdAt""#)?
		.query_map(params![1, user_id], |row| Ok((Head::from_row(row)?, row.get(9)?)))?
		.collect::<rusqlite::Result<Vec<_>>>()?;

	Ok(rows)
}

/// `playlistsContaining`: the ids (aliases for the system ones) of the user's playlists holding
/// the video, oldest first.
pub fn playlists_containing(
	connection: &Connection,
	user_id: &str,
	video_id: &str,
) -> Result<Vec<String>, HttpError> {
	let rows = connection
		.prepare_cached(r#"select "playlists"."id", "playlists"."userId", "playlists"."kind" from "playlists" inner join "playlist_videos" on (("playlist_videos"."playlistId" = "playlists"."id") and ("playlist_videos"."videoId" = ?)) where "playlists"."userId" = ? order by "playlists"."createdAt""#)?
		.query_map(params![video_id, user_id], |row| {
			let id: String = row.get(0)?;
			let owner: String = row.get(1)?;
			let kind: Option<String> = row.get(2)?;

			Ok(match Kind::from_column(kind.as_deref()) {
				Some(kind) if owner == user_id => kind.prefix().to_owned(),
				_ => id,
			})
		})?
		.collect::<rusqlite::Result<Vec<_>>>()?;

	Ok(rows)
}

/// `titleTaken`: whether the user has a playlist with this title, other than `except`.
pub fn title_taken(
	connection: &Connection,
	user_id: &str,
	title: &str,
	except: Option<&str>,
) -> Result<bool, HttpError> {
	let id: Option<String> = connection
		.prepare_cached(r#"select "id" from "playlists" where (("playlists"."userId" = ?) and ("playlists"."title" = ?))"#)?
		.query_row(params![user_id, title], |row| row.get(0))
		.optional()?;

	Ok(id.is_some_and(|id| Some(id.as_str()) != except))
}

/// `PlaylistVideoRow`: one entry of a playlist, with its video.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
	pub video_id: String,
	pub rank: String,
	pub added_at: i64,
	pub progress: Option<JsNumber>,
	pub title: Option<String>,
	pub channel_id: Option<String>,
	pub channel_title: Option<String>,
	pub duration: Option<JsNumber>,
	pub views: Option<JsNumber>,
	pub kind: String,
	pub published_at: Option<i64>,
	pub scheduled_at: Option<i64>,
	pub started_at: Option<i64>,
	pub members_only: bool,
	pub unavailable: bool,
	pub updated_at: Option<i64>,
}

impl Entry {
	fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
		Ok(Self {
			video_id: row.get(0)?,
			rank: row.get(1)?,
			added_at: ms(row.get_ref(2)?).unwrap_or(0),
			progress: JsNumber::from_sql(row.get_ref(3)?),
			title: row.get(4)?,
			channel_id: row.get(5)?,
			channel_title: row.get(6)?,
			duration: JsNumber::from_sql(row.get_ref(7)?),
			views: JsNumber::from_sql(row.get_ref(8)?),
			kind: row.get(9)?,
			published_at: ms(row.get_ref(10)?),
			scheduled_at: ms(row.get_ref(11)?),
			started_at: ms(row.get_ref(12)?),
			members_only: flag(row.get_ref(13)?),
			unavailable: flag(row.get_ref(14)?),
			updated_at: ms(row.get_ref(15)?),
		})
	}
}

/// `entrySelect(db, viewer)`: the entry columns, the viewer's history progress probed by key.
const ENTRY_SELECT: &str = r#"select "playlist_videos"."videoId", "playlist_videos"."rank", "playlist_videos"."addedAt", "history"."progress", "videos"."title", "videos"."channelId", "channels"."title", "videos"."duration", "videos"."views", "videos"."type", "videos"."publishedAt", "videos"."scheduledAt", "videos"."startedAt", "videos"."membersOnly", "videos"."unavailable", "videos"."updatedAt" from "playlist_videos" inner join "videos" on "videos"."id" = "playlist_videos"."videoId" left join "channels" on "channels"."id" = "videos"."channelId" left join "playlist_videos" "history" on (("history"."playlistId" = ?) and ("history"."videoId" = "playlist_videos"."videoId"))"#;

/// What [`list_entries`] lists.
#[derive(Debug, Clone, Default)]
pub struct EntriesQuery {
	/// The keyset: entries below this rank (the decoded cursor).
	pub after: Option<String>,
	/// Every word must be in the video's or the channel's title.
	pub words: Vec<String>,
	/// Entries to list (`PLAYLIST_PAGE_SIZE` by default; capped at 1000 as `MAX_LIMIT`).
	pub limit: usize,
	/// `order: 'addedAt'`: most recently added first.
	pub by_added: bool,
}

/// `escapeLike`.
fn escape_like(word: &str) -> String {
	let mut out = String::with_capacity(word.len() + 2);

	for c in word.chars() {
		if matches!(c, '\\' | '%' | '_') {
			out.push('\\');
		}

		out.push(c);
	}

	out
}

/// `listPlaylistEntries(...).entries` plus whether there are more after them: `limit + 1` rows of
/// the playlist, filtered and ordered as drizzle builds the query.
pub fn list_entries(
	connection: &Connection,
	playlist_id: &str,
	query: &EntriesQuery,
	viewer: &Viewer,
) -> Result<(Vec<Entry>, bool), HttpError> {
	let size = query.limit.min(1000);
	let mut conditions = vec![r#""playlist_videos"."playlistId" = ?"#.to_owned()];
	let mut values: Vec<Value> = vec![
		Value::Text(viewer.system_id(Kind::History)),
		Value::Text(playlist_id.to_owned()),
	];

	if let Some(after) = &query.after {
		conditions.push(r#""playlist_videos"."rank" > ?"#.to_owned());
		values.push(Value::Text(after.clone()));
	}

	for word in &query.words {
		conditions.push(
			r#"(("videos"."title" LIKE ? ESCAPE '\') or ("channels"."title" LIKE ? ESCAPE '\'))"#
				.to_owned(),
		);
		let pattern = format!("%{}%", escape_like(word));
		values.push(Value::Text(pattern.clone()));
		values.push(Value::Text(pattern));
	}

	// drizzle's `and()` wraps each condition, and the whole, only when there are several
	let filter = if conditions.len() == 1 {
		conditions.remove(0)
	} else {
		format!(
			"({})",
			conditions
				.iter()
				.map(|condition| format!("({condition})"))
				.collect::<Vec<_>>()
				.join(" and ")
		)
	};
	let order = if query.by_added {
		r#""playlist_videos"."addedAt" desc, "playlist_videos"."rank" asc, "playlist_videos"."videoId" asc"#
	} else {
		r#""playlist_videos"."rank" asc, "playlist_videos"."videoId" asc"#
	};
	let sql = format!("{ENTRY_SELECT} where {filter} order by {order} limit ? offset ?");

	values.push(Value::Integer(i64::try_from(size + 1).unwrap_or(i64::MAX)));
	values.push(Value::Integer(0));

	let mut entries = connection
		.prepare_cached(&sql)?
		.query_map(rusqlite::params_from_iter(values), Entry::from_row)?
		.collect::<rusqlite::Result<Vec<_>>>()?;
	let more = entries.len() > size;
	entries.truncate(size);

	if !viewer.tracks_progress() {
		for entry in &mut entries {
			entry.progress = None;
		}
	}

	Ok((entries, more))
}

/// `readPlaylistEntry(playlistId, videoId, { viewer })`.
pub fn read_entry(
	connection: &Connection,
	playlist_id: &str,
	video_id: &str,
	viewer: &Viewer,
) -> Result<Option<Entry>, HttpError> {
	let sql = format!(
		r#"{ENTRY_SELECT} where (("playlist_videos"."playlistId" = ?) and ("playlist_videos"."videoId" = ?))"#
	);
	let entry = connection
		.prepare_cached(&sql)?
		.query_row(
			params![viewer.system_id(Kind::History), playlist_id, video_id],
			Entry::from_row,
		)
		.optional()?;

	Ok(entry.map(|mut entry| {
		if !viewer.tracks_progress() {
			entry.progress = None;
		}

		entry
	}))
}

/// The video row a write needs: `None` without one, `Some(true)` for a stub the refresh job hasn't
/// filled yet (`updatedAt` null), `Some(false)` for a known video.
pub fn video_row(connection: &Connection, video_id: &str) -> Result<Option<bool>, HttpError> {
	Ok(connection
		.prepare_cached(r#"select "updatedAt" from "videos" where "videos"."id" = ?"#)?
		.query_row([video_id], |row| {
			Ok(row.get_ref(0)?.data_type() == rusqlite::types::Type::Null)
		})
		.optional()?)
}

/// `addVideo`'s check inside its transaction: whether the video row exists.
pub fn video_known(connection: &Connection, video_id: &str) -> Result<bool, HttpError> {
	Ok(connection
		.prepare_cached(r#"select "id" from "videos" where "videos"."id" = ?"#)?
		.query_row([video_id], |_| Ok(()))
		.optional()?
		.is_some())
}

/// `firstRank`: the top entry's key.
fn first_rank(connection: &Connection, playlist_id: &str) -> Result<Option<String>, HttpError> {
	Ok(connection
		.prepare_cached(r#"select "rank" from "playlist_videos" where "playlist_videos"."playlistId" = ? order by "playlist_videos"."rank" asc limit ?"#)?
		.query_row(params![playlist_id, 1], |row| row.get(0))
		.optional()?)
}

/// `rankAtTop`.
fn rank_at_top(connection: &Connection, playlist_id: &str) -> Result<String, HttpError> {
	rank::at_top(first_rank(connection, playlist_id)?.as_deref()).map_err(HttpError::internal)
}

const INSERT_ENTRY: &str = r#"insert into "playlist_videos" ("playlistId", "videoId", "rank", "addedAt", "progress") values (?, ?, ?, ?, null) on conflict do nothing returning "videoId""#;

/// `addToPlaylist`: the video at the top, unless it is in the playlist already. Whether it was
/// added.
pub fn add_to_playlist(
	connection: &Connection,
	playlist_id: &str,
	video_id: &str,
	now_ms: i64,
) -> Result<bool, HttpError> {
	let rank = rank_at_top(connection, playlist_id)?;

	insert_entry(connection, playlist_id, video_id, &rank, now_ms)
}

/// [`INSERT_ENTRY`]: whether it wrote the row (`returning` gives one row, `on conflict do nothing`
/// none). The insert happens on the first step, so a trigger's `RAISE` or a constraint comes back
/// as that step's error, never as a row.
fn insert_entry(
	connection: &Connection,
	playlist_id: &str,
	video_id: &str,
	rank: &str,
	now_ms: i64,
) -> Result<bool, HttpError> {
	Ok(connection
		.prepare_cached(INSERT_ENTRY)?
		.query_row(params![playlist_id, video_id, rank, now_ms], |_| Ok(()))
		.optional()?
		.is_some())
}

/// `removeFromPlaylist`.
pub fn remove_from_playlist(
	connection: &Connection,
	playlist_id: &str,
	video_id: &str,
) -> Result<(), HttpError> {
	connection
		.prepare_cached(r#"delete from "playlist_videos" where (("playlist_videos"."playlistId" = ?) and ("playlist_videos"."videoId" = ?))"#)?
		.execute(params![playlist_id, video_id])?;

	Ok(())
}

/// `recordWatch`: the video at the top of the history, a repeat moved back up. Whether it was the
/// first watch; nothing without watch history.
pub fn record_watch(
	connection: &Connection,
	viewer: &Viewer,
	video_id: &str,
	now_ms: i64,
) -> Result<bool, HttpError> {
	if !viewer.watch_history {
		return Ok(false);
	}

	let history = viewer.system_id(Kind::History);
	let rank = rank_at_top(connection, &history)?;

	if insert_entry(connection, &history, video_id, &rank, now_ms)? {
		return Ok(true);
	}

	connection
		.prepare_cached(r#"update "playlist_videos" set "rank" = ?, "addedAt" = ? where (("playlist_videos"."playlistId" = ?) and ("playlist_videos"."videoId" = ?))"#)?
		.execute(params![rank, now_ms, history, video_id])?;

	Ok(false)
}

/// A JavaScript number as `bun:sqlite` binds it: an integer value as an integer, else a double.
/// (The column's integer affinity stores both the same way.)
fn number_value(number: f64) -> Value {
	#[expect(
		clippy::cast_possible_truncation,
		reason = "only integral values well inside the i64 range take this branch"
	)]
	if number.fract() == 0.0 && number.abs() < 9.0e18 {
		Value::Integer(number as i64)
	} else {
		Value::Real(number)
	}
}

/// `saveProgress`: the position of a video in history, the row created at the top on the first
/// heartbeat of a known, non-live video. Whether a row was written; nothing unless the viewer keeps
/// history and positions.
pub fn save_progress(
	connection: &Connection,
	viewer: &Viewer,
	video_id: &str,
	seconds: f64,
	now_ms: i64,
) -> Result<bool, HttpError> {
	if !viewer.watch_history || !viewer.save_position {
		return Ok(false);
	}

	let history = viewer.system_id(Kind::History);
	let seconds = number_value(seconds);
	let updated = connection
		.prepare_cached(
			"
		UPDATE playlist_videos
		SET progress = min(?, coalesce(v.duration, ?))
		FROM videos v
		WHERE playlist_videos.playlistId = ?
			AND playlist_videos.videoId = ?
			AND v.id = playlist_videos.videoId
			AND v.type NOT IN ('livestream', 'station')
	",
		)?
		.execute(params![seconds, seconds, history, video_id])?;

	if updated > 0 {
		return Ok(true);
	}

	let rank = rank_at_top(connection, &history)?;
	let inserted = connection
		.prepare_cached(
			"
			INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt, progress)
			SELECT ?, v.id, ?, ?, min(?, coalesce(v.duration, ?))
			FROM videos v
			WHERE v.id = ? AND v.type NOT IN ('livestream', 'station')
			ON CONFLICT (playlistId, videoId) DO UPDATE SET progress = excluded.progress
		",
		)?
		.execute(params![history, rank, now_ms, seconds, seconds, video_id])?;

	Ok(inserted > 0)
}

/// `markWatched`: the history row at the top, its progress at the duration (null without saved
/// positions). Whether a row was written.
pub fn mark_watched(
	connection: &Connection,
	viewer: &Viewer,
	video_id: &str,
	now_ms: i64,
) -> Result<bool, HttpError> {
	if !viewer.watch_history {
		return Ok(false);
	}

	let history = viewer.system_id(Kind::History);
	let rank = rank_at_top(connection, &history)?;
	let sql = if viewer.save_position {
		"
			INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt, progress)
			SELECT ?, v.id, ?, ?, v.duration
			FROM videos v
			WHERE v.id = ?
			ON CONFLICT (playlistId, videoId) DO UPDATE SET
				rank = excluded.rank,
				addedAt = excluded.addedAt,
				progress = excluded.progress
		"
	} else {
		"
			INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt, progress)
			SELECT ?, v.id, ?, ?, NULL
			FROM videos v
			WHERE v.id = ?
			ON CONFLICT (playlistId, videoId) DO UPDATE SET
				rank = excluded.rank,
				addedAt = excluded.addedAt,
				progress = excluded.progress
		"
	};
	let changes = connection
		.prepare_cached(sql)?
		.execute(params![history, rank, now_ms, video_id])?;

	Ok(changes > 0)
}

/// `getRating`: the user's rating of the video, `0` when never rated.
pub fn rating(connection: &Connection, user_id: &str, video_id: &str) -> Result<i64, HttpError> {
	Ok(connection
		.prepare_cached(r#"select "value" from "video_ratings" where (("video_ratings"."userId" = ?) and ("video_ratings"."videoId" = ?))"#)?
		.query_row(params![user_id, video_id], |row| row.get::<_, i64>(0))
		.optional()?
		.unwrap_or(0))
}

/// `rateVideo`: the rating, and `LL` holding exactly the liked videos.
pub fn rate_video(
	connection: &Connection,
	viewer: &Viewer,
	video_id: &str,
	value: i64,
	now_ms: i64,
) -> Result<(), HttpError> {
	connection
		.prepare_cached(r#"insert into "video_ratings" ("userId", "videoId", "value", "ratedAt") values (?, ?, ?, ?) on conflict ("video_ratings"."userId", "video_ratings"."videoId") do update set "value" = ?, "ratedAt" = ?"#)?
		.execute(params![viewer.id, video_id, value, now_ms, value, now_ms])?;

	let liked = viewer.system_id(Kind::Liked);

	if value == 1 {
		add_to_playlist(connection, &liked, video_id, now_ms)?;
	} else {
		remove_from_playlist(connection, &liked, video_id)?;
	}

	Ok(())
}

/// `channelOf`: the video's channel (`''` when the row names none), `None` without a row.
pub fn channel_of(connection: &Connection, video_id: &str) -> Result<Option<String>, HttpError> {
	let row: Option<Option<String>> = connection
		.prepare_cached(r#"select "channelId" from "videos" where "videos"."id" = ?"#)?
		.query_row([video_id], |row| row.get(0))
		.optional()?;

	Ok(row.map(Option::unwrap_or_default))
}

/// `getVideoState`'s answer, as the watch patch carries it.
#[derive(Debug, Clone, PartialEq)]
pub struct VideoState {
	pub rating: JsNumber,
	pub subscribed: bool,
	pub progress: Option<JsNumber>,
}

/// `getVideoState`: one select of key probes.
pub fn video_state(
	connection: &Connection,
	viewer: &Viewer,
	video_id: &str,
	channel_id: &str,
) -> Result<VideoState, HttpError> {
	let watch_later = viewer.system_id(Kind::WatchLater);
	let read = |row: &Row<'_>| {
		Ok(VideoState {
			rating: JsNumber::from_sql(row.get_ref(0)?).unwrap_or(JsNumber::Int(0)),
			subscribed: matches!(row.get_ref(2)?, ValueRef::Integer(1)),
			progress: JsNumber::from_sql(row.get_ref(3)?),
		})
	};

	let state = if viewer.tracks_progress() {
		connection
			.prepare_cached(
				"SELECT
		COALESCE((SELECT value FROM video_ratings WHERE userId = ? AND videoId = ?), 0) AS rating,
		EXISTS (SELECT 1 FROM playlist_videos WHERE playlistId = ? AND videoId = ?) AS watchLater,
		EXISTS (SELECT 1 FROM subscriptions WHERE userId = ? AND channelId = ?) AS subscribed,
		(SELECT progress FROM playlist_videos WHERE playlistId = ? AND videoId = ?) AS progress",
			)?
			.query_row(
				params![
					viewer.id,
					video_id,
					watch_later,
					video_id,
					viewer.id,
					channel_id,
					viewer.system_id(Kind::History),
					video_id
				],
				read,
			)?
	} else {
		connection
			.prepare_cached(
				"SELECT
		COALESCE((SELECT value FROM video_ratings WHERE userId = ? AND videoId = ?), 0) AS rating,
		EXISTS (SELECT 1 FROM playlist_videos WHERE playlistId = ? AND videoId = ?) AS watchLater,
		EXISTS (SELECT 1 FROM subscriptions WHERE userId = ? AND channelId = ?) AS subscribed,
		NULL AS progress",
			)?
			.query_row(
				params![
					viewer.id,
					video_id,
					watch_later,
					video_id,
					viewer.id,
					channel_id
				],
				read,
			)?
	};

	Ok(state)
}

/// The database half of `invalidateRecommendationPool`: the pool is rebuilt on its next read.
pub fn reset_recommendation_pool(connection: &Connection, user_id: &str) -> Result<(), HttpError> {
	connection
		.prepare_cached(r#"update "feed_recommendation_pools" set "builtAt" = ? where "feed_recommendation_pools"."userId" = ?"#)?
		.execute(params![0, user_id])?;

	Ok(())
}

/// A new playlist's row (`createPlaylist` without a source). Its id.
pub fn insert_playlist(
	connection: &Connection,
	id: &str,
	user_id: &str,
	title: &str,
	description: &str,
	privacy: &str,
	now_ms: i64,
) -> Result<String, HttpError> {
	Ok(connection
		.prepare_cached(r#"insert into "playlists" ("id", "userId", "kind", "title", "description", "privacy", "videoCount", "createdAt", "updatedAt") values (?, ?, null, ?, ?, ?, ?, ?, ?) returning "id""#)?
		.query_row(
			params![id, user_id, title, description, privacy, 0, now_ms, now_ms],
			|row| row.get(0),
		)?)
}

/// The columns `updatePlaylist` sets, in drizzle's order; `updatedAt` follows (`$onUpdateFn`).
#[derive(Debug, Clone, Default)]
pub struct PlaylistSet {
	pub title: Option<String>,
	pub description: Option<String>,
	pub privacy: Option<&'static str>,
}

impl PlaylistSet {
	#[must_use]
	pub fn is_empty(&self) -> bool {
		self.title.is_none() && self.description.is_none() && self.privacy.is_none()
	}
}

/// `tx.update(playlistsTable).set(set)`.
pub fn update_playlist(
	connection: &Connection,
	id: &str,
	set: &PlaylistSet,
	now_ms: i64,
) -> Result<(), HttpError> {
	let mut columns = Vec::new();
	let mut values: Vec<Value> = Vec::new();

	for (column, value) in [
		("title", set.title.clone()),
		("description", set.description.clone()),
		("privacy", set.privacy.map(str::to_owned)),
	] {
		if let Some(value) = value {
			columns.push(format!(r#""{column}" = ?"#));
			values.push(Value::Text(value));
		}
	}

	columns.push(r#""updatedAt" = ?"#.to_owned());
	values.push(Value::Integer(now_ms));
	values.push(Value::Text(id.to_owned()));

	let sql = format!(
		r#"update "playlists" set {} where "playlists"."id" = ?"#,
		columns.join(", ")
	);
	connection
		.prepare_cached(&sql)?
		.execute(rusqlite::params_from_iter(values))?;

	Ok(())
}

/// `deletePlaylist`'s delete; the entries go with it (`on delete cascade`).
pub fn delete_playlist(connection: &Connection, id: &str) -> Result<(), HttpError> {
	connection
		.prepare_cached(r#"delete from "playlists" where "playlists"."id" = ?"#)?
		.execute([id])?;

	Ok(())
}

/// `clearPlaylist`'s delete.
pub fn clear_playlist(connection: &Connection, id: &str) -> Result<(), HttpError> {
	connection
		.prepare_cached(
			r#"delete from "playlist_videos" where "playlist_videos"."playlistId" = ?"#,
		)?
		.execute([id])?;

	Ok(())
}

/// `rankOf`: a video's key in the playlist, `None` when it isn't in it.
pub fn rank_of(
	connection: &Connection,
	playlist_id: &str,
	video_id: &str,
) -> Result<Option<String>, HttpError> {
	Ok(connection
		.prepare_cached(r#"select "rank" from "playlist_videos" where (("playlist_videos"."playlistId" = ?) and ("playlist_videos"."videoId" = ?))"#)?
		.query_row(params![playlist_id, video_id], |row| row.get(0))
		.optional()?)
}

/// `moveVideo`'s neighbour below the new place: the first entry after `above` that isn't the moved
/// video.
pub fn rank_below(
	connection: &Connection,
	playlist_id: &str,
	video_id: &str,
	above: Option<&str>,
) -> Result<Option<String>, HttpError> {
	let below = match above {
		Some(above) => connection
			.prepare_cached(r#"select "rank" from "playlist_videos" where (("playlist_videos"."playlistId" = ?) and ("playlist_videos"."videoId" <> ?) and ("playlist_videos"."rank" > ?)) order by "playlist_videos"."rank" asc limit ?"#)?
			.query_row(params![playlist_id, video_id, above, 1], |row| row.get(0))
			.optional()?,
		None => connection
			.prepare_cached(r#"select "rank" from "playlist_videos" where (("playlist_videos"."playlistId" = ?) and ("playlist_videos"."videoId" <> ?)) order by "playlist_videos"."rank" asc limit ?"#)?
			.query_row(params![playlist_id, video_id, 1], |row| row.get(0))
			.optional()?,
	};

	Ok(below)
}

/// `moveVideo`'s write: one row takes its new key.
pub fn set_rank(
	connection: &Connection,
	playlist_id: &str,
	video_id: &str,
	rank: &str,
) -> Result<(), HttpError> {
	connection
		.prepare_cached(r#"update "playlist_videos" set "rank" = ? where (("playlist_videos"."playlistId" = ?) and ("playlist_videos"."videoId" = ?))"#)?
		.execute(params![rank, playlist_id, video_id])?;

	Ok(())
}
