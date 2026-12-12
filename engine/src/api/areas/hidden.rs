//! `api:hidden`, the M3 pilot: the viewer's hidden videos and channels (`/api/hidden/**`) and their
//! feed feedback, "Not interested" and "Don't recommend channel" (`/api/feed/feedback/**`).
//!
//! Ports `pages/api/hidden/**`, `pages/api/feed/feedback/**`, `features/feed/server/mark-routes.ts`
//! and `server/hidden.ts`. Every statement is drizzle's, word for word, so the two processes write
//! the same rows. Nothing Bun caches derives from these tables (the feeds read the hidden ids and
//! the feedback per request), so the writes carry no invalidation.

use http::Method;
use rusqlite::{Connection, OptionalExtension as _, Row, params};
use serde::Serialize;

use crate::api::json::{IsoDate, JsNumber};
use crate::api::params::{channel_id_param, video_id_param};
use crate::api::urls::Avatars;
use crate::api::{Call, HttpError, Reply, Route};

/// The routes, in the order of the TS files.
#[must_use]
pub fn routes() -> Vec<Route> {
	vec![
		Route::new(Method::GET, "/api/hidden", "/api/hidden", list_hidden)
			.user()
			.no_store(),
		Route::new(
			Method::DELETE,
			"/api/hidden/videos",
			"/api/hidden/videos",
			unhide_all_videos,
		)
		.user()
		.no_store(),
		Route::new(
			Method::PUT,
			"/api/hidden/videos/{id}",
			"/api/hidden/videos/[id]",
			|call| mark(call, Mark::HiddenVideo, true),
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/hidden/videos/{id}",
			"/api/hidden/videos/[id]",
			|call| mark(call, Mark::HiddenVideo, false),
		)
		.user()
		.no_store(),
		Route::new(
			Method::PUT,
			"/api/hidden/channels/{id}",
			"/api/hidden/channels/[id]",
			|call| mark(call, Mark::HiddenChannel, true),
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/hidden/channels/{id}",
			"/api/hidden/channels/[id]",
			|call| mark(call, Mark::HiddenChannel, false),
		)
		.user()
		.no_store(),
		Route::new(
			Method::GET,
			"/api/feed/feedback",
			"/api/feed/feedback",
			list_feedback,
		)
		.user()
		.no_store(),
		Route::new(
			Method::PUT,
			"/api/feed/feedback/videos/{id}",
			"/api/feed/feedback/videos/[id]",
			|call| mark(call, Mark::NotInterested, true),
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/feed/feedback/videos/{id}",
			"/api/feed/feedback/videos/[id]",
			|call| mark(call, Mark::NotInterested, false),
		)
		.user()
		.no_store(),
		Route::new(
			Method::PUT,
			"/api/feed/feedback/channels/{id}",
			"/api/feed/feedback/channels/[id]",
			|call| mark(call, Mark::BlockedChannel, true),
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/feed/feedback/channels/{id}",
			"/api/feed/feedback/channels/[id]",
			|call| mark(call, Mark::BlockedChannel, false),
		)
		.user()
		.no_store(),
	]
}

/// `ListedVideo`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedVideo {
	pub id: String,
	pub title: Option<String>,
	pub channel_id: Option<String>,
	pub channel_name: Option<String>,
	pub duration: Option<JsNumber>,
	pub added_at: IsoDate,
}

/// `ListedChannel`, with `avatarUrl` as stored (the route signs it).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedChannel {
	pub id: String,
	pub name: Option<String>,
	pub handle: Option<String>,
	pub avatar_url: Option<String>,
	pub added_at: IsoDate,
}

#[derive(Serialize)]
struct Lists {
	channels: Vec<ListedChannel>,
	videos: Vec<ListedVideo>,
}

fn listed_video(row: &Row<'_>) -> rusqlite::Result<ListedVideo> {
	Ok(ListedVideo {
		id: row.get(0)?,
		title: row.get(1)?,
		channel_id: row.get(2)?,
		channel_name: row.get(3)?,
		duration: JsNumber::from_sql(row.get_ref(4)?),
		added_at: IsoDate(row.get(5)?),
	})
}

fn listed_channel(row: &Row<'_>) -> rusqlite::Result<ListedChannel> {
	Ok(ListedChannel {
		id: row.get(0)?,
		name: row.get(1)?,
		handle: row.get(2)?,
		avatar_url: row.get(3)?,
		added_at: IsoDate(row.get(4)?),
	})
}

fn videos(
	connection: &Connection,
	sql: &str,
	values: impl rusqlite::Params,
) -> rusqlite::Result<Vec<ListedVideo>> {
	connection
		.prepare_cached(sql)?
		.query_map(values, listed_video)?
		.collect()
}

fn channels(
	connection: &Connection,
	sql: &str,
	values: impl rusqlite::Params,
) -> rusqlite::Result<Vec<ListedChannel>> {
	connection
		.prepare_cached(sql)?
		.query_map(values, listed_channel)?
		.collect()
}

/// `listHiddenVideos`.
pub fn list_hidden_videos(
	connection: &Connection,
	user_id: &str,
) -> rusqlite::Result<Vec<ListedVideo>> {
	videos(
		connection,
		r#"select "hidden_videos"."videoId", "videos"."title", "videos"."channelId", "channels"."title", "videos"."duration", "hidden_videos"."createdAt" from "hidden_videos" left join "videos" on "videos"."id" = "hidden_videos"."videoId" left join "channels" on "channels"."id" = "videos"."channelId" where "hidden_videos"."userId" = ? order by "hidden_videos"."createdAt" desc"#,
		[user_id],
	)
}

/// `listHiddenChannels`.
pub fn list_hidden_channels(
	connection: &Connection,
	user_id: &str,
) -> rusqlite::Result<Vec<ListedChannel>> {
	channels(
		connection,
		r#"select "hidden_channels"."channelId", "channels"."title", "channels"."handle", "channels"."avatarUrl", "hidden_channels"."createdAt" from "hidden_channels" left join "channels" on "channels"."id" = "hidden_channels"."channelId" where "hidden_channels"."userId" = ? order by "hidden_channels"."createdAt" desc"#,
		[user_id],
	)
}

/// `listNotInterestedVideos`.
pub fn list_not_interested_videos(
	connection: &Connection,
	user_id: &str,
) -> rusqlite::Result<Vec<ListedVideo>> {
	videos(
		connection,
		r#"select "feed_feedback"."targetId", "videos"."title", "videos"."channelId", "channels"."title", "videos"."duration", "feed_feedback"."createdAt" from "feed_feedback" left join "videos" on "videos"."id" = "feed_feedback"."targetId" left join "channels" on "channels"."id" = "videos"."channelId" where (("feed_feedback"."userId" = ?) and ("feed_feedback"."kind" = ?)) order by "feed_feedback"."createdAt" desc"#,
		params![user_id, "video"],
	)
}

/// `listBlockedChannels`.
pub fn list_blocked_channels(
	connection: &Connection,
	user_id: &str,
) -> rusqlite::Result<Vec<ListedChannel>> {
	channels(
		connection,
		r#"select "feed_feedback"."targetId", "channels"."title", "channels"."handle", "channels"."avatarUrl", "feed_feedback"."createdAt" from "feed_feedback" left join "channels" on "channels"."id" = "feed_feedback"."targetId" where (("feed_feedback"."userId" = ?) and ("feed_feedback"."kind" = ?)) order by "feed_feedback"."createdAt" desc"#,
		params![user_id, "channel"],
	)
}

/// One of the four lists a viewer keeps marks in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mark {
	/// `setVideoHidden`.
	HiddenVideo,
	/// `setChannelHidden`.
	HiddenChannel,
	/// `setVideoNotInterested`.
	NotInterested,
	/// `setChannelBlocked`.
	BlockedChannel,
}

impl Mark {
	/// The id parameter the route takes (`videoIdParam` or `channelIdParam`).
	fn id_param(self, value: Option<&str>) -> Result<String, HttpError> {
		match self {
			Self::HiddenVideo | Self::NotInterested => video_id_param(value),
			Self::HiddenChannel | Self::BlockedChannel => channel_id_param(value),
		}
	}
}

/// Sets or clears one mark, as drizzle writes it: `insert … on conflict do nothing` with
/// `createdAt` = `now_ms`, or the `delete`.
pub fn set_mark(
	connection: &Connection,
	mark: Mark,
	user_id: &str,
	id: &str,
	on: bool,
	now_ms: i64,
) -> rusqlite::Result<()> {
	let _ = match (mark, on) {
		(Mark::HiddenVideo, true) => connection
			.prepare_cached(r#"insert into "hidden_videos" ("userId", "videoId", "createdAt") values (?, ?, ?) on conflict do nothing"#)?
			.execute(params![user_id, id, now_ms])?,
		(Mark::HiddenVideo, false) => connection
			.prepare_cached(r#"delete from "hidden_videos" where (("hidden_videos"."userId" = ?) and ("hidden_videos"."videoId" = ?))"#)?
			.execute(params![user_id, id])?,
		(Mark::HiddenChannel, true) => connection
			.prepare_cached(r#"insert into "hidden_channels" ("userId", "channelId", "createdAt") values (?, ?, ?) on conflict do nothing"#)?
			.execute(params![user_id, id, now_ms])?,
		(Mark::HiddenChannel, false) => connection
			.prepare_cached(r#"delete from "hidden_channels" where (("hidden_channels"."userId" = ?) and ("hidden_channels"."channelId" = ?))"#)?
			.execute(params![user_id, id])?,
		(Mark::NotInterested | Mark::BlockedChannel, true) => connection
			.prepare_cached(r#"insert into "feed_feedback" ("userId", "kind", "targetId", "createdAt") values (?, ?, ?, ?) on conflict do nothing"#)?
			.execute(params![user_id, feedback_kind(mark), id, now_ms])?,
		(Mark::NotInterested | Mark::BlockedChannel, false) => connection
			.prepare_cached(r#"delete from "feed_feedback" where (("feed_feedback"."userId" = ?) and ("feed_feedback"."kind" = ?) and ("feed_feedback"."targetId" = ?))"#)?
			.execute(params![user_id, feedback_kind(mark), id])?,
	};

	Ok(())
}

fn feedback_kind(mark: Mark) -> &'static str {
	if mark == Mark::BlockedChannel {
		"channel"
	} else {
		"video"
	}
}

/// `unhideAllVideos`.
pub fn unhide_all(connection: &Connection, user_id: &str) -> rusqlite::Result<()> {
	connection
		.prepare_cached(r#"delete from "hidden_videos" where "hidden_videos"."userId" = ?"#)?
		.execute([user_id])?;

	Ok(())
}

/// Whether the user has any mark at all, for tests.
pub fn has_marks(connection: &Connection, user_id: &str) -> rusqlite::Result<bool> {
	connection
		.query_row(
			r#"select 1 from "hidden_videos" where "userId" = ?1 union all select 1 from "hidden_channels" where "userId" = ?1 union all select 1 from "feed_feedback" where "userId" = ?1 limit 1"#,
			[user_id],
			|_| Ok(()),
		)
		.optional()
		.map(|found| found.is_some())
}

fn now_ms(call: &Call) -> i64 {
	i64::try_from(call.now_ms()).unwrap_or(i64::MAX)
}

/// Signs every channel's avatar as `signedAvatarUrl` does.
fn sign_avatars(call: &Call, channels: &mut [ListedChannel]) -> Result<(), HttpError> {
	let mut avatars = Avatars::new(call.media_urls(), call.origin(), call.now_s());

	for channel in channels {
		channel.avatar_url = avatars.signed(channel.avatar_url.as_deref())?;
	}

	Ok(())
}

/// `GET /api/hidden`.
async fn list_hidden(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let (mut channels, videos) = call
		.read(move |connection| {
			Ok((
				list_hidden_channels(connection, &user_id)?,
				list_hidden_videos(connection, &user_id)?,
			))
		})
		.await?;

	sign_avatars(&call, &mut channels)?;
	Reply::json(&Lists { channels, videos })
}

/// `GET /api/feed/feedback`.
async fn list_feedback(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let (mut channels, videos) = call
		.read(move |connection| {
			Ok((
				list_blocked_channels(connection, &user_id)?,
				list_not_interested_videos(connection, &user_id)?,
			))
		})
		.await?;

	sign_avatars(&call, &mut channels)?;
	Reply::json(&Lists { channels, videos })
}

/// `markRoutes`: `PUT` (on) and `DELETE` (off) of one mark. 204.
async fn mark(call: Call, mark: Mark, on: bool) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let id = mark.id_param(call.param("id"))?;
	let now = now_ms(&call);

	call.write(move |connection| Ok(set_mark(connection, mark, &user_id, &id, on, now)?))
		.await?;

	Ok(Reply::no_content())
}

/// `DELETE /api/hidden/videos`. 204.
async fn unhide_all_videos(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();

	call.write(move |connection| Ok(unhide_all(connection, &user_id)?))
		.await?;

	Ok(Reply::no_content())
}

#[cfg(test)]
mod tests {
	use super::*;

	fn database() -> Connection {
		let connection = Connection::open_in_memory().unwrap_or_else(|e| panic!("{e}"));
		connection
			.execute_batch(
				r"
				CREATE TABLE channels (id TEXT PRIMARY KEY, title TEXT, handle TEXT, avatarUrl TEXT);
				CREATE TABLE videos (id TEXT PRIMARY KEY, title TEXT, channelId TEXT, duration INTEGER);
				CREATE TABLE hidden_videos (userId TEXT NOT NULL, videoId TEXT NOT NULL, createdAt INTEGER NOT NULL, PRIMARY KEY (userId, videoId));
				CREATE TABLE hidden_channels (userId TEXT NOT NULL, channelId TEXT NOT NULL, createdAt INTEGER NOT NULL, PRIMARY KEY (userId, channelId));
				CREATE TABLE feed_feedback (userId TEXT NOT NULL, kind TEXT NOT NULL, targetId TEXT NOT NULL, createdAt INTEGER NOT NULL, PRIMARY KEY (userId, kind, targetId));
				INSERT INTO channels VALUES ('UCaaaaaaaaaaaaaaaaaaaaaa', 'Chan', 'chan', 'https://yt3.ggpht.com/a=s88-c-k-c0x00ffffff-no-rj');
				INSERT INTO videos VALUES ('dQw4w9WgXcQ', 'Never', 'UCaaaaaaaaaaaaaaaaaaaaaa', 213);
				",
			)
			.unwrap_or_else(|e| panic!("{e}"));
		connection
	}

	fn ok<T>(result: rusqlite::Result<T>) -> T {
		result.unwrap_or_else(|e| panic!("{e}"))
	}

	#[test]
	fn marks_are_idempotent_and_listed_newest_first() {
		let db = database();

		ok(set_mark(
			&db,
			Mark::HiddenVideo,
			"u1",
			"dQw4w9WgXcQ",
			true,
			1_000,
		));
		ok(set_mark(
			&db,
			Mark::HiddenVideo,
			"u1",
			"dQw4w9WgXcQ",
			true,
			5_000,
		));
		ok(set_mark(
			&db,
			Mark::HiddenVideo,
			"u1",
			"unknown0000",
			true,
			2_000,
		));

		let listed = ok(list_hidden_videos(&db, "u1"));
		assert_eq!(
			serde_json::to_string(&listed).unwrap_or_default(),
			r#"[{"id":"unknown0000","title":null,"channelId":null,"channelName":null,"duration":null,"addedAt":"1970-01-01T00:00:02.000Z"},{"id":"dQw4w9WgXcQ","title":"Never","channelId":"UCaaaaaaaaaaaaaaaaaaaaaa","channelName":"Chan","duration":213,"addedAt":"1970-01-01T00:00:01.000Z"}]"#
		);

		ok(set_mark(
			&db,
			Mark::HiddenVideo,
			"u1",
			"dQw4w9WgXcQ",
			false,
			0,
		));
		ok(set_mark(
			&db,
			Mark::HiddenVideo,
			"u1",
			"dQw4w9WgXcQ",
			false,
			0,
		));
		assert_eq!(ok(list_hidden_videos(&db, "u1")).len(), 1);

		ok(unhide_all(&db, "u1"));
		assert!(!ok(has_marks(&db, "u1")));
	}

	#[test]
	fn feedback_kinds_stay_apart() {
		let db = database();

		ok(set_mark(
			&db,
			Mark::NotInterested,
			"u1",
			"dQw4w9WgXcQ",
			true,
			1,
		));
		ok(set_mark(
			&db,
			Mark::BlockedChannel,
			"u1",
			"UCaaaaaaaaaaaaaaaaaaaaaa",
			true,
			2,
		));
		ok(set_mark(
			&db,
			Mark::HiddenChannel,
			"u1",
			"UCaaaaaaaaaaaaaaaaaaaaaa",
			true,
			3,
		));

		assert_eq!(ok(list_not_interested_videos(&db, "u1")).len(), 1);
		let blocked = ok(list_blocked_channels(&db, "u1"));
		assert_eq!(
			serde_json::to_string(&blocked).unwrap_or_default(),
			r#"[{"id":"UCaaaaaaaaaaaaaaaaaaaaaa","name":"Chan","handle":"chan","avatarUrl":"https://yt3.ggpht.com/a=s88-c-k-c0x00ffffff-no-rj","addedAt":"1970-01-01T00:00:00.002Z"}]"#
		);
		assert_eq!(ok(list_hidden_channels(&db, "u1")).len(), 1);

		ok(set_mark(
			&db,
			Mark::BlockedChannel,
			"u1",
			"UCaaaaaaaaaaaaaaaaaaaaaa",
			false,
			0,
		));
		assert_eq!(ok(list_blocked_channels(&db, "u1")).len(), 0);
		assert_eq!(ok(list_not_interested_videos(&db, "u1")).len(), 1);
	}

	#[test]
	fn ids_are_checked_per_list() {
		assert!(Mark::HiddenVideo.id_param(Some("dQw4w9WgXcQ")).is_ok());
		assert_eq!(
			Mark::NotInterested
				.id_param(Some("too-short"))
				.err()
				.map(|error| error.code),
			Some("INVALID_VIDEO_ID".into())
		);
		assert_eq!(
			Mark::BlockedChannel
				.id_param(Some("dQw4w9WgXcQ"))
				.err()
				.map(|error| error.code),
			Some("INVALID_CHANNEL_ID".into())
		);
	}
}
