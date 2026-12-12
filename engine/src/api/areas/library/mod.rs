//! `api:library` (M3.b): native playlists, Watch later, Liked and History (`/api/playlists/**`), and
//! the viewer's state of a video (`PATCH /api/watch/<id>`).
//!
//! Ports `pages/api/playlists/**`, `PATCH` of `pages/api/watch/[id].ts`,
//! `features/library/server/{library,playlist,playlist-entries,playlist.native,ratings,viewer-state}.ts`,
//! `server/playlist-rank.ts` ([`rank`]) and `server/cursor.ts` for its one kind ([`cursor`]). The
//! SQL is drizzle's ([`store`]); the triggers on `playlist_videos` keep `videoCount`, `updatedAt` and
//! the `LL` ratings for the engine's writes as they do for Bun's.
//!
//! # What goes to Bun
//!
//! - `POST /api/playlists` with a `source`: copying a YouTube playlist.
//! - `GET /api/playlists/<id>` for an id that is no library playlist: the YouTube playlist.
//! - Adding a video to a playlist, and a rating, a watch or "watched", when the video has no row or
//!   only a stub (never filled by the refresh job, `updatedAt` null): Bun fetches it from YouTube
//!   first (`getVideoInfo`), so the Liked and History pages never show a stub. A known video is
//!   written as it is stored: Bun's fetch would only refresh metadata the refresh jobs keep
//!   current, and it already skips the network while the video's details are fresh and goes on
//!   without it when YouTube fails. A position alone never fetches, in Bun or here.
//!
//! The write's own transaction checks the row again (the engine's `cache-prune` may delete an
//! unreferenced video in between) and hands the request to Bun if it went.
//!
//! # Limits and caches
//!
//! The History writes spend `progress` inside the handler (`call.spend`; when Bun owns the bucket
//! and can't be reached, the request goes to Bun, as a declared limit's would), as Bun's
//! `checkLimits` does: one token for `PUT /api/playlists/HL/videos/<id>`, one for a watch patch that names
//! `played`, `progress` or `watched`; a rating alone spends none. Bun spends it before it fetches
//! the video, so where a request Bun takes is spent depends on the bucket's owner
//! ([`spends_here`]):
//!
//! - **The engine's** (`api:invidious-auth` is on too, the default): spent here before the
//!   hand-off, so a user out of tokens gets the 429 for a stub or an unknown video as well. Bun's
//!   route then spends its own copy of the bucket too. It can't stand down: a request the engine
//!   forwarded before any limit (a refresh cookie, Basic credentials) looks the same to it, and
//!   only Bun counts those. The second spend adds no budget: every request it counts already
//!   passed the engine's bucket or never reached it.
//! - **Bun's:** not spent here for a request Bun takes; Bun's route spends it once. Only a prune
//!   race (the row went between the check and the write) spends it twice.
//!
//! The preferences a write obeys are read inside its `BEGIN IMMEDIATE` transaction. A write that
//! changes a like (`LL`'s videos, a rating that changed) resets the recommendation pool:
//! `builtAt = 0` in the same transaction, and the `recommendation-pool` event for Bun's memory,
//! exactly where Bun calls `invalidateRecommendationPool`. No other cache of Bun's derives from
//! these tables.

pub(crate) mod body;
mod cursor;
pub mod rank;
pub(crate) mod store;

use http::header::{self, HeaderValue};
use http::{Method, StatusCode};
use serde::Serialize;

use self::body::PlaylistBody;
use self::store::{EntriesQuery, Entry, Head, Kind, PlaylistSet, Viewer};
use crate::api::json::{IsoDate, JsNumber};
use crate::api::limits::{RouteLimit, Subject};
use crate::api::params::{playlist_id_param, query_int, query_string, video_id_param};
use crate::api::{Call, HttpError, Invalidation, Reply, Route};

const PLAYLISTS: &str = "/api/playlists";
const PLAYLIST: &str = "/api/playlists/[playlistId]";
const PLAYLIST_VIDEOS: &str = "/api/playlists/[playlistId]/videos";
const PLAYLIST_VIDEO: &str = "/api/playlists/[playlistId]/videos/[videoId]";
const WATCH: &str = "/api/watch/[id]";

/// `MAX_ITEMS`: the most videos `?items=` lists per playlist.
const MAX_ITEMS: i64 = 20;

/// `PLAYLIST_PAGE_SIZE`.
const PAGE_SIZE: usize = 100;

/// `PLAYLIST_TITLE_MAX_LENGTH` and `PLAYLIST_DESCRIPTION_MAX_LENGTH`, in UTF-16 code units.
const TITLE_MAX: usize = 150;
const DESCRIPTION_MAX: usize = 500;

/// `HISTORY_QUERY_MAX_LENGTH`, in code points.
const QUERY_MAX: usize = 200;

/// `parseJson`'s `maxBytes` of each body: create and update, move, the watch patch
/// (`BODY_LIMITS.progress`).
const PLAYLIST_BODY_MAX: usize = 4096;
const MOVE_BODY_MAX: usize = 256;
const PATCH_BODY_MAX: usize = 1024;

/// The bucket History writes spend (`{ bucket: 'progress', subject: 'user' }`).
pub(crate) const PROGRESS: RouteLimit = RouteLimit::new("progress", Subject::User);

/// The routes, in the order of the TS files.
#[must_use]
pub fn routes() -> Vec<Route> {
	vec![
		Route::new(Method::GET, "/api/playlists", PLAYLISTS, list)
			.user()
			.no_store(),
		Route::new(Method::POST, "/api/playlists", PLAYLISTS, create)
			.user()
			.no_store(),
		Route::new(Method::GET, "/api/playlists/{playlistId}", PLAYLIST, read).no_store(),
		Route::new(
			Method::PATCH,
			"/api/playlists/{playlistId}",
			PLAYLIST,
			update,
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/playlists/{playlistId}",
			PLAYLIST,
			remove,
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/playlists/{playlistId}/videos",
			PLAYLIST_VIDEOS,
			clear,
		)
		.user()
		.no_store(),
		Route::new(
			Method::PUT,
			"/api/playlists/{playlistId}/videos/{videoId}",
			PLAYLIST_VIDEO,
			add_video,
		)
		.user()
		.no_store(),
		Route::new(
			Method::PATCH,
			"/api/playlists/{playlistId}/videos/{videoId}",
			PLAYLIST_VIDEO,
			move_video,
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/playlists/{playlistId}/videos/{videoId}",
			PLAYLIST_VIDEO,
			remove_video,
		)
		.user()
		.no_store(),
		Route::new(Method::PATCH, "/api/watch/{id}", WATCH, patch_viewer)
			.user()
			.no_store(),
	]
}

// ---------------------------------------------------------------------------
// Documents (`playlist.native.ts`)
// ---------------------------------------------------------------------------

/// `NativePlaylist`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct NativePlaylist {
	id: String,
	kind: Option<String>,
	title: String,
	description: String,
	privacy: String,
	video_count: i64,
	updated_at: IsoDate,
	author: String,
}

impl NativePlaylist {
	fn new(head: Head, viewer_id: &str) -> Self {
		Self {
			id: head.alias(viewer_id),
			kind: head.kind,
			title: head.title,
			description: head.description,
			privacy: head.privacy,
			video_count: head.video_count,
			updated_at: IsoDate(head.updated_at),
			author: head.author,
		}
	}
}

/// `NativePlaylistEntry`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeEntry {
	video_id: String,
	added_at: IsoDate,
	progress: Option<JsNumber>,
	title: Option<String>,
	channel_id: Option<String>,
	channel_title: Option<String>,
	duration: Option<JsNumber>,
	views: Option<JsNumber>,
	#[serde(rename = "type")]
	kind: String,
	published_at: Option<IsoDate>,
	scheduled_at: Option<IsoDate>,
	started_at: Option<IsoDate>,
	members_only: bool,
	unavailable: bool,
	updated_at: Option<IsoDate>,
	thumbnail_url: String,
}

/// `NativePlaylistRow`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeRow {
	id: String,
	kind: Option<String>,
	title: String,
	video_count: i64,
	updated_at: IsoDate,
	privacy: String,
	first_video_id: Option<String>,
	thumbnail_url: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	contains: Option<bool>,
	#[serde(skip_serializing_if = "Option::is_none")]
	videos: Option<Vec<NativeEntry>>,
}

/// `{ playlists }` of `GET /api/playlists`.
#[derive(Serialize)]
struct Playlists {
	playlists: Vec<NativeRow>,
}

/// `{ ...nativePlaylist, videos, nextCursor }` of `GET /api/playlists/<id>`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Page {
	#[serde(flatten)]
	playlist: NativePlaylist,
	videos: Vec<NativeEntry>,
	next_cursor: Option<String>,
}

/// `signedThumbnailUrl`: the signed `hqdefault` of the video.
fn thumbnail(call: &Call, video_id: &str) -> Result<String, HttpError> {
	call.media_urls()
		.aux_url(
			call.origin(),
			&format!("/vi/{video_id}/hqdefault.jpg"),
			call.now_s(),
		)
		.map_err(HttpError::internal)
}

/// `nativePlaylistEntry`.
fn native_entry(call: &Call, entry: Entry) -> Result<NativeEntry, HttpError> {
	Ok(NativeEntry {
		thumbnail_url: thumbnail(call, &entry.video_id)?,
		video_id: entry.video_id,
		added_at: IsoDate(entry.added_at),
		progress: entry.progress,
		title: entry.title,
		channel_id: entry.channel_id,
		channel_title: entry.channel_title,
		duration: entry.duration,
		views: entry.views,
		kind: entry.kind,
		published_at: entry.published_at.map(IsoDate),
		scheduled_at: entry.scheduled_at.map(IsoDate),
		started_at: entry.started_at.map(IsoDate),
		members_only: entry.members_only,
		unavailable: entry.unavailable,
		updated_at: entry.updated_at.map(IsoDate),
	})
}

fn native_entries(call: &Call, entries: Vec<Entry>) -> Result<Vec<NativeEntry>, HttpError> {
	entries
		.into_iter()
		.map(|entry| native_entry(call, entry))
		.collect()
}

// ---------------------------------------------------------------------------
// The commands' rules (`library.ts`)
// ---------------------------------------------------------------------------

fn error(status: StatusCode, code: &'static str, message: &'static str) -> HttpError {
	HttpError::new(status, code, message)
}

/// `isSystemPlaylistAlias`.
pub(crate) fn is_alias(id: &str) -> bool {
	matches!(id, "WL" | "LL" | "HL")
}

/// `resolvePlaylist(user, id, { write })`: the playlist an id names for this viewer. A missing
/// playlist and someone else's private one are the same 404; `write` also needs ownership (403).
pub(crate) fn resolve(
	connection: &rusqlite::Connection,
	viewer_id: &str,
	id: &str,
	write: bool,
) -> Result<Head, HttpError> {
	let playlist_id = if is_alias(id) {
		format!("{id}{viewer_id}")
	} else {
		id.to_owned()
	};

	match store::read_head(connection, &playlist_id)? {
		Some(head) if head.user_id == viewer_id => Ok(head),
		Some(head) if head.privacy != "private" => {
			if write {
				Err(error(StatusCode::FORBIDDEN, "FORBIDDEN", "Invalid user"))
			} else {
				Ok(head)
			}
		}
		_ => Err(error(
			StatusCode::NOT_FOUND,
			"PLAYLIST_NOT_FOUND",
			"Playlist does not exist.",
		)),
	}
}

/// `assertCustom`: system playlists keep their title, description and privacy, and stay.
pub(crate) fn assert_custom(head: &Head) -> Result<(), HttpError> {
	if head.kind.is_some() {
		return Err(error(
			StatusCode::FORBIDDEN,
			"SYSTEM_PLAYLIST",
			"A system playlist cannot be changed or deleted",
		));
	}

	Ok(())
}

/// `assertWritable`: History takes a watch only while the viewer keeps one.
pub(crate) fn assert_writable(head: &Head, viewer: &Viewer) -> Result<(), HttpError> {
	if head.kind() == Some(Kind::History) && !viewer.watch_history {
		return Err(error(
			StatusCode::CONFLICT,
			"WATCH_HISTORY_OFF",
			"Watch history is disabled in preferences.",
		));
	}

	Ok(())
}

/// `playlistTitle`: trimmed, not empty, at most 150 UTF-16 code units.
pub(crate) fn playlist_title(value: &str) -> Result<String, HttpError> {
	let title = crate::js::trim(value);

	if title.is_empty() {
		return Err(error(
			StatusCode::BAD_REQUEST,
			"INVALID_TITLE",
			"Title is required",
		));
	}

	if crate::js::utf16_len(title) > TITLE_MAX {
		return Err(error(
			StatusCode::BAD_REQUEST,
			"INVALID_TITLE",
			"Title too long",
		));
	}

	Ok(title.to_owned())
}

/// `playlistDescription`.
pub(crate) fn playlist_description(value: String) -> Result<String, HttpError> {
	if crate::js::utf16_len(&value) > DESCRIPTION_MAX {
		return Err(error(
			StatusCode::BAD_REQUEST,
			"INVALID_DESCRIPTION",
			"Description too long",
		));
	}

	Ok(value)
}

pub(crate) fn title_taken() -> HttpError {
	error(
		StatusCode::CONFLICT,
		"PLAYLIST_TITLE_TAKEN",
		"A playlist with this title already exists.",
	)
}

/// `writtenHead`: the head of a playlist the transaction just wrote.
pub(crate) fn written_head(connection: &rusqlite::Connection, id: &str) -> Result<Head, HttpError> {
	store::read_head(connection, id)?
		.ok_or_else(|| HttpError::internal("A playlist that was just written exists"))
}

/// `parseHistoryQuery`: the trimmed text, `None` past 200 code points.
fn history_query(param: Option<&str>) -> Option<String> {
	let trimmed = crate::js::trim(param.unwrap_or_default());

	(trimmed.chars().count() <= QUERY_MAX).then(|| trimmed.to_owned())
}

/// `query.split(/\s+/u).filter(Boolean)`.
fn words(query: &str) -> Vec<String> {
	query
		.split(crate::js::is_js_whitespace)
		.filter(|word| !word.is_empty())
		.map(str::to_owned)
		.collect()
}

/// A new playlist id, as `nope-id`'s `customAlphabet(lowercase + numbers, 16)` makes them.
pub(crate) fn new_playlist_id() -> Result<String, HttpError> {
	const ALPHABET: &[u8; 36] = b"abcdefghijklmnopqrstuvwxyz0123456789";
	let mut id = String::with_capacity(16);

	while id.len() < 16 {
		let mut bytes = [0_u8; 32];
		getrandom::fill(&mut bytes).map_err(HttpError::internal)?;

		// 252 = 7 × 36: rejecting the rest keeps every character equally likely
		for byte in bytes.into_iter().filter(|byte| *byte < 252) {
			if id.len() == 16 {
				break;
			}

			id.push(char::from(ALPHABET[usize::from(byte % 36)]));
		}
	}

	Ok(id)
}

fn now_ms(call: &Call) -> i64 {
	i64::try_from(call.now_ms()).unwrap_or(i64::MAX)
}

/// `likedPlaylistChanged`: the recommendation pool's memory in Bun, after a write to `LL`.
pub(crate) fn liked_changed(reply: Reply, head: &Head) -> Reply {
	if head.kind() == Some(Kind::Liked) {
		reply.invalidate(Invalidation::RecommendationPool {
			user_id: head.user_id.clone(),
		})
	} else {
		reply
	}
}

/// The database half of `likedPlaylistChanged`, in the write's transaction.
pub(crate) fn reset_if_liked(
	connection: &rusqlite::Connection,
	head: &Head,
) -> Result<(), HttpError> {
	if head.kind() == Some(Kind::Liked) {
		store::reset_recommendation_pool(connection, &head.user_id)?;
	}

	Ok(())
}

fn decode_playlist_body(bytes: &[u8], with_source: bool) -> Result<PlaylistBody, HttpError> {
	body::playlist_body(&body::decode(bytes)?, with_source)
}

// ---------------------------------------------------------------------------
// `/api/playlists`
// ---------------------------------------------------------------------------

/// `GET /api/playlists?contains=&items=`: the viewer's playlists, `WL`, `LL` and `HL` included.
async fn list(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let contains = query_string(call.query(), "contains");
	let items = query_int(call.query(), "items", 1, MAX_ITEMS, 0)?;
	let contains = contains.map(|id| video_id_param(Some(&id))).transpose()?;

	let (containing, rows) = call
		.read(move |connection| {
			let viewer = store::viewer(connection, &user_id)?;
			let containing = contains
				.map(|video_id| store::playlists_containing(connection, &user_id, &video_id))
				.transpose()?;
			let mut rows = Vec::new();

			for (head, first) in store::list_heads(connection, &user_id)? {
				// `firstEntries`: Watch later and Liked list the most recently added
				let videos = if items > 0 {
					let query = EntriesQuery {
						limit: usize::try_from(items).unwrap_or(0),
						by_added: matches!(head.kind(), Some(Kind::WatchLater | Kind::Liked)),
						..EntriesQuery::default()
					};
					Some(store::list_entries(connection, &head.id, &query, &viewer)?.0)
				} else {
					None
				};

				rows.push((head, first, videos));
			}

			Ok((containing, rows))
		})
		.await?;

	let user_id = call.user()?.id.clone();
	let mut playlists = Vec::with_capacity(rows.len());

	for (head, first, videos) in rows {
		let id = head.alias(&user_id);

		playlists.push(NativeRow {
			contains: containing.as_ref().map(|ids| ids.contains(&id)),
			thumbnail_url: first
				.as_deref()
				.map(|video_id| thumbnail(&call, video_id))
				.transpose()?,
			videos: videos
				.map(|entries| native_entries(&call, entries))
				.transpose()?,
			id,
			kind: head.kind,
			title: head.title,
			video_count: head.video_count,
			updated_at: IsoDate(head.updated_at),
			privacy: head.privacy,
			first_video_id: first,
		});
	}

	Reply::json(&Playlists { playlists })
}

/// `POST /api/playlists`: a new, empty playlist (201 with its `Location`). A copy of a YouTube
/// playlist (`source`) is Bun's.
async fn create(mut call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let bytes = call.body_bytes(PLAYLIST_BODY_MAX).await?;
	let input = decode_playlist_body(&bytes, true)?;

	if input.source.is_some() {
		return Ok(call.forward());
	}

	let description = playlist_description(input.description.unwrap_or_default())?;
	let title = playlist_title(input.title.as_deref().ok_or_else(|| {
		error(
			StatusCode::BAD_REQUEST,
			"INVALID_TITLE",
			"Title is required",
		)
	})?)?;
	let privacy = input.privacy.unwrap_or("private");
	let id = new_playlist_id()?;
	let now = now_ms(&call);

	let head = call
		.transaction(move |transaction| {
			if store::title_taken(transaction, &user_id, &title, None)? {
				return Err(title_taken());
			}

			let id = store::insert_playlist(
				transaction,
				&id,
				&user_id,
				&title,
				&description,
				privacy,
				now,
			)?;

			written_head(transaction, &id)
		})
		.await?;

	let playlist = NativePlaylist::new(head, &call.user()?.id);
	let location = HeaderValue::from_str(&format!("/api/playlists/{}", playlist.id))
		.map_err(HttpError::internal)?;

	Ok(Reply::json_status(StatusCode::CREATED, &playlist)?.header(header::LOCATION, location))
}

/// `GET /api/playlists/<id>?cursor=&q=`: a page of a library playlist the viewer may see. Any other
/// id is a YouTube playlist, which Bun fetches.
async fn read(call: Call) -> Result<Reply, HttpError> {
	let id = playlist_id_param(call.param("playlistId"))?;
	let Some(user_id) = call.identity().map(|identity| identity.user.id.clone()) else {
		// The anonymous gate keeps guests from here (401, or Bun for the page budget)
		return Ok(call.forward());
	};
	let cursor = query_string(call.query(), "cursor");
	let q = query_string(call.query(), "q");

	let page = call
		.read(move |connection| {
			if !is_alias(&id) && store::read_head(connection, &id)?.is_none() {
				return Ok(None);
			}

			let viewer = store::viewer(connection, &user_id)?;
			let head = resolve(connection, &user_id, &id, false)?;
			let query = history_query(q.as_deref()).ok_or_else(|| {
				error(
					StatusCode::BAD_REQUEST,
					"INVALID_QUERY",
					"Query is longer than 200 characters",
				)
			})?;
			let after = cursor
				.map(|cursor| cursor::decode(&head.id, &cursor))
				.transpose()?;
			let query = EntriesQuery {
				after,
				words: words(&query),
				limit: PAGE_SIZE,
				by_added: false,
			};
			let (entries, more) = store::list_entries(connection, &head.id, &query, &viewer)?;

			Ok(Some((head, entries, more)))
		})
		.await?;

	let Some((head, entries, more)) = page else {
		return Ok(call.forward());
	};

	let next_cursor = entries
		.last()
		.filter(|_| more)
		.map(|last| cursor::encode(&head.id, &last.rank));
	let user_id = call.user()?.id.clone();

	Reply::json(&Page {
		videos: native_entries(&call, entries)?,
		playlist: NativePlaylist::new(head, &user_id),
		next_cursor,
	})
}

/// `PATCH /api/playlists/<id>`: title, description or privacy of a playlist the viewer made.
async fn update(mut call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let id = playlist_id_param(call.param("playlistId"))?;

	// Refuse someone else's playlist before reading the body
	{
		let (user_id, id) = (user_id.clone(), id.clone());
		call.read(move |connection| resolve(connection, &user_id, &id, true))
			.await?;
	}

	let bytes = call.body_bytes(PLAYLIST_BODY_MAX).await?;
	let input = decode_playlist_body(&bytes, false)?;
	let now = now_ms(&call);

	let head = {
		let user_id = user_id.clone();
		call.transaction(move |transaction| {
			let head = resolve(transaction, &user_id, &id, true)?;
			assert_custom(&head)?;

			let mut set = PlaylistSet::default();

			if let Some(title) = input.title {
				let title = playlist_title(&title)?;

				if store::title_taken(transaction, &user_id, &title, Some(&head.id))? {
					return Err(title_taken());
				}

				set.title = Some(title);
			}

			if let Some(description) = input.description {
				set.description = Some(playlist_description(description)?);
			}

			set.privacy = input.privacy;

			if set.is_empty() {
				return Ok(head);
			}

			store::update_playlist(transaction, &head.id, &set, now)?;
			written_head(transaction, &head.id)
		})
		.await?
	};

	Reply::json(&NativePlaylist::new(head, &user_id))
}

/// `DELETE /api/playlists/<id>`: the playlist and its entries; 403 for a system playlist.
async fn remove(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let id = playlist_id_param(call.param("playlistId"))?;

	call.transaction(move |transaction| {
		let head = resolve(transaction, &user_id, &id, true)?;
		assert_custom(&head)?;
		store::delete_playlist(transaction, &head.id)
	})
	.await?;

	Ok(Reply::no_content())
}

/// `DELETE /api/playlists/<id>/videos`: every video out (on `HL` the history, on `LL` every like).
async fn clear(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let id = playlist_id_param(call.param("playlistId"))?;

	let head = call
		.transaction(move |transaction| {
			let head = resolve(transaction, &user_id, &id, true)?;
			store::clear_playlist(transaction, &head.id)?;
			reset_if_liked(transaction, &head)?;

			Ok(head)
		})
		.await?;

	Ok(liked_changed(Reply::no_content(), &head))
}

/// The playlist and video a `/videos/<videoId>` route names (`target`).
fn target(call: &Call) -> Result<(String, String), HttpError> {
	Ok((
		playlist_id_param(call.param("playlistId"))?,
		video_id_param(call.param("videoId"))?,
	))
}

/// Whether a History write spends `progress` in the engine, given whether it then `forwards` the
/// request to Bun. An engine-owned bucket is spent before the hand-off, where Bun's route spends it
/// (before its fetch), so the forwarded requests draw on the same budget as the rest. A Bun-owned
/// bucket is left to Bun's route for a request Bun takes, which spends it once.
pub(crate) fn spends_here(call: &Call, forwards: bool) -> bool {
	!forwards || call.engine_owns(&PROGRESS)
}

/// What an add's transaction came to.
enum Added {
	Done {
		head: Box<Head>,
		entry: Box<Entry>,
		added: bool,
	},
	/// The video row went (`cache-prune`) after the check: Bun fetches it.
	Gone,
}

/// `addVideo`'s transaction: the viewer, their playlist and the video read again inside it, then
/// the entry written.
fn add_entry(
	transaction: &rusqlite::Connection,
	user_id: &str,
	playlist_id: &str,
	video_id: &str,
	now: i64,
) -> Result<Added, HttpError> {
	// The preferences as they are inside the write, not as they were before it
	let viewer = store::viewer(transaction, user_id)?;
	let head = resolve(transaction, &viewer.id, playlist_id, true)?;
	assert_writable(&head, &viewer)?;

	// The check and the insert share this transaction (see the module docs)
	if !store::video_known(transaction, video_id)? {
		return Ok(Added::Gone);
	}

	let added = if head.kind() == Some(Kind::History) {
		store::record_watch(transaction, &viewer, video_id, now)?
	} else {
		store::add_to_playlist(transaction, &head.id, video_id, now)?
	};

	reset_if_liked(transaction, &head)?;

	let entry = store::read_entry(transaction, &head.id, video_id, &viewer)?
		.ok_or_else(|| HttpError::internal("A video that was just added is in the playlist"))?;

	Ok(Added::Done {
		head: Box::new(head),
		entry: Box::new(entry),
		added,
	})
}

/// `PUT /api/playlists/<id>/videos/<videoId>`: the video at the top (201), or where it is already
/// (200). On `HL` a watch: a repeat moves it back up, 409 with watch history off, and one
/// `progress` token. On `LL` a like.
async fn add_video(call: Call) -> Result<Reply, HttpError> {
	let (playlist_id, video_id) = target(&call)?;
	let user_id = call.user()?.id.clone();

	let (head, row) = {
		let (user_id, playlist_id, video_id) =
			(user_id.clone(), playlist_id.clone(), video_id.clone());
		call.read(move |connection| {
			let head = resolve(connection, &user_id, &playlist_id, true)?;
			let row = store::video_row(connection, &video_id)?;

			Ok((head, row))
		})
		.await?
	};

	// Bun fetches the video before it writes: a video without a row, or a stub, is its to add
	let forwards = row != Some(false);

	// Bun's route spends `progress` for a watch before `addVideo` fetches anything
	if head.kind() == Some(Kind::History) && spends_here(&call, forwards) {
		match call.spend(PROGRESS).await {
			Ok(None) => {}
			Ok(Some(retry_after)) => return Err(HttpError::rate_limited(retry_after)),
			// Bun owns the bucket and didn't answer: nothing was spent, so Bun takes the request
			Err(_) => return Ok(call.forward()),
		}
	}

	if forwards {
		return Ok(call.forward());
	}

	let now = now_ms(&call);
	let outcome = call
		.transaction(move |transaction| {
			add_entry(transaction, &user_id, &playlist_id, &video_id, now)
		})
		.await?;

	let Added::Done { head, entry, added } = outcome else {
		return Ok(call.forward());
	};
	let status = if added {
		StatusCode::CREATED
	} else {
		StatusCode::OK
	};
	let reply = Reply::json_status(status, &native_entry(&call, *entry)?)?;

	Ok(liked_changed(reply, &head))
}

/// `PATCH /api/playlists/<id>/videos/<videoId>`: the video just below `after`, or at the top.
async fn move_video(mut call: Call) -> Result<Reply, HttpError> {
	let (playlist_id, video_id) = target(&call)?;
	let user_id = call.user()?.id.clone();

	// Refuse someone else's playlist before reading the body
	{
		let (user_id, playlist_id) = (user_id.clone(), playlist_id.clone());
		call.read(move |connection| resolve(connection, &user_id, &playlist_id, true))
			.await?;
	}

	let bytes = call.body_bytes(MOVE_BODY_MAX).await?;
	let after = body::move_body(&body::decode(&bytes)?)?;

	if after.as_deref() == Some(video_id.as_str()) {
		return Err(error(
			StatusCode::BAD_REQUEST,
			"INVALID_AFTER",
			"A video cannot follow itself",
		));
	}

	let entry = call
		.transaction(move |transaction| {
			let viewer = store::viewer(transaction, &user_id)?;
			let head = resolve(transaction, &user_id, &playlist_id, true)?;

			if head.kind() == Some(Kind::History) {
				return Err(error(
					StatusCode::BAD_REQUEST,
					"PLAYLIST_ORDER_FIXED",
					"History is ordered by when you watched",
				));
			}

			let above = match &after {
				Some(after) => store::rank_of(transaction, &head.id, after)?,
				None => None,
			};

			if store::rank_of(transaction, &head.id, &video_id)?.is_none()
				|| (after.is_some() && above.is_none())
			{
				return Err(error(
					StatusCode::NOT_FOUND,
					"VIDEO_NOT_IN_PLAYLIST",
					"The playlist does not contain this video",
				));
			}

			let below = store::rank_below(transaction, &head.id, &video_id, above.as_deref())?;
			let rank =
				rank::between(above.as_deref(), below.as_deref()).map_err(HttpError::internal)?;
			store::set_rank(transaction, &head.id, &video_id, &rank)?;

			store::read_entry(transaction, &head.id, &video_id, &viewer)?.ok_or_else(|| {
				HttpError::internal("A video that was just moved is in the playlist")
			})
		})
		.await?;

	Reply::json(&native_entry(&call, entry)?)
}

/// `DELETE /api/playlists/<id>/videos/<videoId>`: 204, also when it was not there.
async fn remove_video(call: Call) -> Result<Reply, HttpError> {
	let (playlist_id, video_id) = target(&call)?;
	let user_id = call.user()?.id.clone();

	let head = call
		.transaction(move |transaction| {
			let head = resolve(transaction, &user_id, &playlist_id, true)?;
			store::remove_from_playlist(transaction, &head.id, &video_id)?;
			reset_if_liked(transaction, &head)?;

			Ok(head)
		})
		.await?;

	Ok(liked_changed(Reply::no_content(), &head))
}

// ---------------------------------------------------------------------------
// `PATCH /api/watch/<id>` (`viewer-state.ts`)
// ---------------------------------------------------------------------------

/// `WatchPatchResult`.
#[derive(Serialize)]
struct WatchPatch {
	viewer: WatchViewer,
	skipped: Vec<&'static str>,
}

#[derive(Serialize)]
struct WatchViewer {
	rating: JsNumber,
	progress: Option<JsNumber>,
	subscribed: bool,
	playlists: Vec<String>,
}

/// What the watch patch's transaction came to.
enum Patched {
	Done {
		result: WatchPatch,
		rating_changed: bool,
	},
	/// The video row went after the check, and the patch fetches it: Bun's.
	Gone,
}

/// `updateViewerState`'s transaction: the viewer read again inside it, then every field written.
fn apply_patch(
	transaction: &rusqlite::Connection,
	user_id: &str,
	video_id: &str,
	patch: body::ViewerPatch,
	now: i64,
) -> Result<Patched, HttpError> {
	// The preferences as they are inside the write, not as they were before it
	let viewer = store::viewer(transaction, user_id)?;
	let Some(channel_id) = store::channel_of(transaction, video_id)? else {
		if patch.fetches_video() {
			return Ok(Patched::Gone);
		}

		return Err(error(
			StatusCode::NOT_FOUND,
			"VIDEO_NOT_FOUND",
			"Video not found",
		));
	};

	let previous = match patch.rating {
		Some(_) => Some(store::rating(transaction, &viewer.id, video_id)?),
		None => None,
	};
	// `recordWatch` writes exactly when watch history is on
	let mut skipped = if patch.played && !viewer.watch_history {
		vec!["played"]
	} else {
		Vec::new()
	};

	if let Some(rating) = patch.rating {
		store::rate_video(transaction, &viewer, video_id, rating, now)?;
	}

	if patch.played {
		store::record_watch(transaction, &viewer, video_id, now)?;
	}

	if let Some(seconds) = patch.progress
		&& !store::save_progress(transaction, &viewer, video_id, seconds, now)?
	{
		skipped.push("progress");
	}

	if patch.watched && !store::mark_watched(transaction, &viewer, video_id, now)? {
		skipped.push("watched");
	}

	// `previous !== patch.rating`
	let rating_changed = patch.rating.is_some() && previous != patch.rating;

	if rating_changed {
		store::reset_recommendation_pool(transaction, &viewer.id)?;
	}

	let state = store::video_state(transaction, &viewer, video_id, &channel_id)?;
	let playlists = store::playlists_containing(transaction, &viewer.id, video_id)?;

	Ok(Patched::Done {
		result: WatchPatch {
			viewer: WatchViewer {
				rating: state.rating,
				progress: state.progress,
				subscribed: state.subscribed,
				playlists,
			},
			skipped,
		},
		rating_changed,
	})
}

/// `PATCH /api/watch/<id>`: the viewer's rating, watch, position and "watched" of a video, in one
/// transaction (`updateViewerState`).
async fn patch_viewer(mut call: Call) -> Result<Reply, HttpError> {
	let video_id = video_id_param(call.param("id"))?;
	let user_id = call.user()?.id.clone();
	let bytes = call.body_bytes(PATCH_BODY_MAX).await?;
	let patch = body::viewer_patch(&body::decode(&bytes)?)?;

	let row = {
		let video_id = video_id.clone();
		call.read(move |connection| store::video_row(connection, &video_id))
			.await?
	};

	// A rating, a watch or "watched" fetches the video first in Bun (see the module docs)
	let forwards = patch.fetches_video() && row != Some(false);

	// `updateViewerState` spends `progress` before it fetches the video
	if patch.writes_history() && spends_here(&call, forwards) {
		match call.spend(PROGRESS).await {
			Ok(None) => {}
			Ok(Some(retry_after)) => return Err(HttpError::rate_limited(retry_after)),
			// As in `add_video`
			Err(_) => return Ok(call.forward()),
		}
	}

	if forwards {
		return Ok(call.forward());
	}

	let now = now_ms(&call);
	let outcome = call
		.transaction(move |transaction| apply_patch(transaction, &user_id, &video_id, patch, now))
		.await?;

	let Patched::Done {
		result,
		rating_changed,
	} = outcome
	else {
		return Ok(call.forward());
	};
	let reply = Reply::json(&result)?;

	if rating_changed {
		return Ok(reply.invalidate(Invalidation::RecommendationPool {
			user_id: call.user()?.id.clone(),
		}));
	}

	Ok(reply)
}

#[cfg(test)]
mod tests;
