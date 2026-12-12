//! `api:invidious-auth` (M3.e): the Invidious API's signed-in routes, `/api/v1/auth/*`, which exist
//! only with `SOUSVIDE_ENABLE_INVIDIOUS_API=on`.
//!
//! Ports `pages/api/v1/auth/**` with `invidiousAuthRoute` and `invidiousRoute`
//! (`server/auth/invidious/route.ts`, `server/invidious/http.ts`). The library and subscription
//! commands under them are `api:library`'s and `api:subscriptions`'s ports, as Bun's routes share
//! `library.ts` and `server/user.ts`; the Invidious documents are in [`docs`], the reads only these
//! routes make in [`store`].
//!
//! # Upstream's envelope
//!
//! Every answer is Invidious's, not the app's: errors are `{"error": message}`, JSON carries
//! `Content-Type: application/json; charset=utf-8`, and everything the route answers (204s
//! included) carries `Access-Control-Allow-Origin: *` and `Cache-Control: no-store`. The route
//! itself checks, in this order: a user (403 `Request must be authenticated`), the API token's
//! scopes against `METHOD:path` below `/api/v1/auth/` (403 `Invalid scope`; a cookie session
//! covers everything), then the handler. A thrown `HttpError` keeps its status and message, and
//! anything else is the 500 `Internal server error`. The middleware's own refusals (CSRF, the
//! private instance's 403) stay the middleware's, as in Bun. `OPTIONS`, like every method a route
//! file doesn't export, is Bun's.
//!
//! # What goes to Bun
//!
//! - `POST /api/v1/auth/subscriptions/<ucid>`: `subscribeToChannel` asks `getChannelInfo` first
//!   (YouTube, or Bun's in-memory channel entry) and Bun's route starts `refreshChannelNow`. The
//!   engine answers the 403s and the 400 for a bad id, and hands every valid request on.
//! - Adding a video the database doesn't have, or has only as a stub (`POST history/<id>`, `POST
//!   playlists/<plid>/videos`): `addVideo` fetches it first. As in `api:library`, the row is checked
//!   before the write and again inside its `BEGIN IMMEDIATE` transaction; a known video is written
//!   without Bun's best-effort `getVideoInfo` refresh.
//!
//! The feed (`listSubscriptionVideos`) reads SQLite only, with no pool, so it is answered here.
//!
//! # Limits and caches
//!
//! `POST history/<id>` spends `progress` (the user's bucket) after the scope check and before
//! anything else, as `invidiousAuthRoute`'s `limit` does, with upstream's 429. When the engine owns
//! the bucket (`api:library` is on too), a request then handed to Bun is spent here, before the
//! video is looked at, and again by Bun's own copy of the bucket, which can only refuse, never add
//! budget (see `api:library`'s docs). When Bun owns it, a request Bun will take (a stub or an
//! unknown video) goes to Bun before anything is spent, and Bun's route spends it once. No other
//! route spends a limit.
//!
//! A write to `LL`'s videos (`POST playlists/LL…/videos`, `DELETE playlists/LL…/videos/<indexId>`)
//! resets the recommendation pool in its transaction and sends `recommendation-pool`, as
//! `likedPlaylistChanged` does. Nothing else these routes write is cached by Bun.

mod docs;
pub mod scope;
mod store;

use std::future::Future;

use http::header::{self, HeaderValue};
use http::{Method, StatusCode};
use serde::Serialize;

use self::docs::Links;
use crate::api::areas::library::{self, body, store as library_store};
use crate::api::areas::subscriptions;
use crate::api::params::{is_channel_id, is_video_id, query_int, query_string};
use crate::api::{Call, HttpError, Reply, Route};
use crate::auth::identity::Credential;

/// `INVIDIOUS_JSON`'s content type.
const INVIDIOUS_CONTENT_TYPE: &str = "application/json; charset=utf-8";

/// Where the paths a token's scopes name start.
const PREFIX: &str = "/api/v1/auth/";

/// `parseJson`'s `maxBytes` per body: a new playlist, a playlist's changes, a video to add.
const CREATE_MAX: usize = 4096;
const PATCH_MAX: usize = 16_384;
const VIDEO_MAX: usize = 1024;

/// `PLAYLIST_PAGE_SIZE`.
const PAGE_SIZE: i64 = 100;

/// How far back the feed reads: 30 days.
const FEED_SINCE_MS: i64 = 30 * 86_400_000;

/// Astro's route patterns, the `route` label of the request metrics.
const HISTORY: &str = "/api/v1/auth/history";
const WATCH: &str = "/api/v1/auth/history/[id]";
const NOTIFICATIONS: &str = "/api/v1/auth/notifications";
const PLAYLISTS: &str = "/api/v1/auth/playlists";
const PLAYLIST: &str = "/api/v1/auth/playlists/[plid]";
const SUBSCRIPTION: &str = "/api/v1/auth/subscriptions/[ucid]";

/// The routes, in the order of the TS files.
#[must_use]
pub fn routes() -> Vec<Route> {
	vec![
		personal(Method::GET, "/api/v1/auth/feed", "/api/v1/auth/feed", feed),
		personal(Method::GET, HISTORY, HISTORY, history),
		personal(Method::DELETE, HISTORY, HISTORY, clear_history),
		personal(Method::POST, "/api/v1/auth/history/{id}", WATCH, watch),
		personal(Method::DELETE, "/api/v1/auth/history/{id}", WATCH, unwatch),
		personal(Method::POST, NOTIFICATIONS, NOTIFICATIONS, subscribe_topics),
		Route::new(Method::GET, NOTIFICATIONS, NOTIFICATIONS, notifications).no_store(),
		personal(Method::GET, PLAYLISTS, PLAYLISTS, list_playlists),
		personal(Method::POST, PLAYLISTS, PLAYLISTS, create_playlist),
		personal(
			Method::GET,
			"/api/v1/auth/playlists/{plid}",
			PLAYLIST,
			read_playlist,
		),
		personal(
			Method::PATCH,
			"/api/v1/auth/playlists/{plid}",
			PLAYLIST,
			update_playlist,
		),
		personal(
			Method::DELETE,
			"/api/v1/auth/playlists/{plid}",
			PLAYLIST,
			delete_playlist,
		),
		personal(
			Method::POST,
			"/api/v1/auth/playlists/{plid}/videos",
			"/api/v1/auth/playlists/[plid]/videos",
			add_video,
		),
		personal(
			Method::DELETE,
			"/api/v1/auth/playlists/{plid}/videos/{indexId}",
			"/api/v1/auth/playlists/[plid]/videos/[indexId]",
			remove_video,
		),
		personal(
			Method::GET,
			"/api/v1/auth/subscriptions",
			"/api/v1/auth/subscriptions",
			list_subscriptions,
		),
		personal(
			Method::POST,
			"/api/v1/auth/subscriptions/{ucid}",
			SUBSCRIPTION,
			subscribe,
		),
		personal(
			Method::DELETE,
			"/api/v1/auth/subscriptions/{ucid}",
			SUBSCRIPTION,
			unsubscribe,
		),
	]
}

// ---------------------------------------------------------------------------
// The envelope (`invidiousRoute`, `invidiousAuthRoute`)
// ---------------------------------------------------------------------------

/// A route under `/api/v1/auth/`, wrapped as `invidiousAuthRoute` wraps it.
fn personal<F, Fut>(method: Method, pattern: &'static str, astro: &'static str, handler: F) -> Route
where
	F: Fn(Call) -> Fut + Send + Sync + Copy + 'static,
	Fut: Future<Output = Result<Reply, HttpError>> + Send + 'static,
{
	Route::new(method, pattern, astro, move |call| guarded(call, handler)).no_store()
}

/// `invidiousAuthRoute`'s checks, then the handler, in upstream's envelope.
async fn guarded<F, Fut>(call: Call, handler: F) -> Result<Reply, HttpError>
where
	F: Fn(Call) -> Fut,
	Fut: Future<Output = Result<Reply, HttpError>>,
{
	let Some(identity) = call.identity() else {
		return Ok(refusal(
			StatusCode::FORBIDDEN,
			"Request must be authenticated",
		));
	};

	if let Credential::ApiToken { scopes, .. } = &identity.credential {
		let path = call.parts.uri.path();
		let subject = format!(
			"{}:{}",
			call.parts.method,
			path.strip_prefix(PREFIX).unwrap_or_default()
		);

		match scope::scopes_cover(scopes, &subject) {
			Some(true) => {}
			Some(false) => return Ok(refusal(StatusCode::FORBIDDEN, "Invalid scope")),
			None => {
				eprintln!("[invidious] a token scope without a path");
				return Ok(refusal(
					StatusCode::INTERNAL_SERVER_ERROR,
					"Internal server error",
				));
			}
		}
	}

	Ok(envelope(handler(call).await))
}

/// What `invidiousRoute` makes of the handler's outcome: CORS on the answer, an `HttpError` as
/// `{"error": message}`, anything unexpected as the 500. A request handed to Bun is left alone.
fn envelope(outcome: Result<Reply, HttpError>) -> Reply {
	match outcome {
		Ok(reply) if reply.forward.is_some() => reply,
		Ok(reply) => reply.header(
			header::ACCESS_CONTROL_ALLOW_ORIGIN,
			HeaderValue::from_static("*"),
		),
		Err(error) => {
			// `HttpError::internal` stands for what the TS didn't throw on purpose
			let message = if error.status == StatusCode::INTERNAL_SERVER_ERROR
				&& error.code == "INTERNAL_ERROR"
			{
				"Internal server error"
			} else {
				&error.message
			};

			refusal(error.status, message)
		}
	}
}

/// `Response.json({ error: message }, { ...INVIDIOUS_JSON, status })`.
fn refusal(status: StatusCode, message: &str) -> Reply {
	#[derive(Serialize)]
	struct Refusal<'a> {
		error: &'a str,
	}

	invidious_json(status, &Refusal { error: message })
		.unwrap_or_else(|_| Reply::from(HttpError::internal("cannot encode an error")))
}

/// `Response.json(value, { ...INVIDIOUS_JSON, status })`.
fn invidious_json<T: Serialize + ?Sized>(
	status: StatusCode,
	value: &T,
) -> Result<Reply, HttpError> {
	Ok(Reply::json_status(status, value)?
		.header(
			header::CONTENT_TYPE,
			HeaderValue::from_static(INVIDIOUS_CONTENT_TYPE),
		)
		.header(
			header::ACCESS_CONTROL_ALLOW_ORIGIN,
			HeaderValue::from_static("*"),
		))
}

/// `invidiousLimited`'s 429.
fn too_many_requests(retry_after: u64) -> Reply {
	refusal(
		StatusCode::TOO_MANY_REQUESTS,
		"Too many requests. Try again later",
	)
	.header(header::RETRY_AFTER, HeaderValue::from(retry_after))
}

fn bad_request(message: impl Into<std::borrow::Cow<'static, str>>) -> HttpError {
	HttpError::new(StatusCode::BAD_REQUEST, "BAD_REQUEST", message)
}

fn links(call: &Call) -> Links<'_> {
	Links {
		urls: call.media_urls(),
		origin: call.origin(),
		now_s: call.now_s(),
	}
}

fn now_ms(call: &Call) -> i64 {
	i64::try_from(call.now_ms()).unwrap_or(i64::MAX)
}

fn user_id(call: &Call) -> Result<String, HttpError> {
	Ok(call.user()?.id.clone())
}

/// The `history/[id]` video id: 400 `Invalid video id: <id>`.
fn history_video_id(call: &Call) -> Result<String, HttpError> {
	let id = call.param("id").unwrap_or_default();

	if is_video_id(id) {
		Ok(id.to_owned())
	} else {
		Err(HttpError::new(
			StatusCode::BAD_REQUEST,
			"INVALID_VIDEO",
			format!("Invalid video id: {id}"),
		))
	}
}

/// `invidiousTitleError`: a title the user already has is upstream's 400.
fn title_error(error: HttpError) -> HttpError {
	if error.code == "PLAYLIST_TITLE_TAKEN" {
		bad_request(error.message)
	} else {
		error
	}
}

/// `title.trim() === ''` after `cleanTitle`: 400 `Invalid title.`
fn checked_title(value: &str) -> Result<String, HttpError> {
	let title = docs::clean_title(value);

	if crate::js::trim(&title).is_empty() {
		return Err(bad_request("Invalid title."));
	}

	Ok(title)
}

fn invalid_privacy() -> HttpError {
	bad_request("Invalid privacy setting.")
}

// ---------------------------------------------------------------------------
// `feed`
// ---------------------------------------------------------------------------

/// `feedPagination`: `max_results` (1–100, else 40) and `page` (from 1, else 1), read with
/// `Number`; the offset stops at 1000.
fn feed_pagination(query: Option<&str>) -> (i64, i64) {
	let number = |name: &str, default: f64| {
		query_string(query, name).map_or(default, |raw| crate::js::number(&raw))
	};
	let raw_limit = number("max_results", 40.0);
	let raw_page = number("page", 1.0);

	#[expect(
		clippy::cast_possible_truncation,
		reason = "safe integers, clamped to small ranges first"
	)]
	let limit = if crate::js::is_safe_integer(raw_limit) {
		raw_limit.clamp(1.0, 100.0) as i64
	} else {
		40
	};
	#[expect(
		clippy::cast_possible_truncation,
		reason = "a safe integer fits an i64 exactly"
	)]
	let page = if crate::js::is_safe_integer(raw_page) {
		(raw_page as i64).max(1)
	} else {
		1
	};

	(limit, (page - 1).saturating_mul(limit).min(1000))
}

#[derive(Serialize)]
struct Feed {
	notifications: [(); 0],
	videos: Vec<docs::ChannelVideo>,
}

/// `GET /api/v1/auth/feed?max_results=&page=`: the subscriptions' videos of the last 30 days,
/// newest first, hidden ones left out.
async fn feed(call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let (limit, offset) = feed_pagination(call.query());
	let now = now_ms(&call);
	let since = now - FEED_SINCE_MS;

	let mut rows = call
		.read(move |connection| store::feed(connection, &user_id, since, limit, offset))
		.await?;

	rows.truncate(usize::try_from(limit).unwrap_or(0));

	let links = links(&call);
	let videos = rows
		.into_iter()
		.map(|video| docs::channel_video(links, video, now))
		.collect::<Result<Vec<_>, _>>()?;

	invidious_json(
		StatusCode::OK,
		&Feed {
			notifications: [],
			videos,
		},
	)
}

// ---------------------------------------------------------------------------
// `history`
// ---------------------------------------------------------------------------

/// `GET /api/v1/auth/history?page=&max_results=`: the watched video ids, newest first.
async fn history(call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let page = query_int(call.query(), "page", 1, 100_000, 1)?;
	let limit = query_int(call.query(), "max_results", 0, 1000, 40)?;

	let ids = call
		.read(move |connection| {
			let head = library::resolve(connection, &user_id, "HL", false)?;
			store::entry_ids(connection, &head.id, (page - 1) * limit, limit)
		})
		.await?;

	invidious_json(StatusCode::OK, &ids)
}

/// `DELETE /api/v1/auth/history`: `clearPlaylist(user, 'HL')`.
async fn clear_history(call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;

	call.transaction(move |transaction| {
		let head = library::resolve(transaction, &user_id, "HL", true)?;
		library_store::clear_playlist(transaction, &head.id)
	})
	.await?;

	Ok(Reply::no_content())
}

/// What adding a video came to.
enum Added<T> {
	Done(T),
	/// The video row went (`cache-prune`) after the check: Bun fetches it.
	Gone,
}

/// `POST /api/v1/auth/history/<id>`: a watch (`addVideo` to `HL`), one `progress` token.
async fn watch(call: Call) -> Result<Reply, HttpError> {
	// Bun's route spends `progress` (Bun's bucket): a request it takes isn't spent here first
	if bun_fetches(&call).await? {
		return Ok(call.forward());
	}

	match call.spend(library::PROGRESS).await {
		Ok(None) => {}
		Ok(Some(retry_after)) => return Ok(too_many_requests(retry_after)),
		// Bun owns the bucket and didn't answer: nothing was spent, so Bun takes the request
		Err(_) => return Ok(call.forward()),
	}

	let video_id = history_video_id(&call)?;
	let user_id = user_id(&call)?;

	let row = {
		let video_id = video_id.clone();
		call.read(move |connection| {
			let viewer = library_store::viewer(connection, &user_id)?;
			let head = library::resolve(connection, &user_id, "HL", true)?;
			library::assert_writable(&head, &viewer)?;

			library_store::video_row(connection, &video_id)
		})
		.await?
	};

	// Bun fetches the video before it writes: a video without a row, or a stub, is its to add
	if row != Some(false) {
		return Ok(call.forward());
	}

	let user_id = self::user_id(&call)?;
	let now = now_ms(&call);
	let outcome = call
		.transaction(move |transaction| {
			let viewer = library_store::viewer(transaction, &user_id)?;
			let head = library::resolve(transaction, &user_id, "HL", true)?;
			library::assert_writable(&head, &viewer)?;

			if !library_store::video_known(transaction, &video_id)? {
				return Ok(Added::Gone);
			}

			library_store::record_watch(transaction, &viewer, &video_id, now)?;

			Ok(Added::Done(()))
		})
		.await?;

	match outcome {
		Added::Done(()) => Ok(Reply::no_content()),
		Added::Gone => Ok(call.forward()),
	}
}

/// Whether a watch is one Bun fetches the video for (a valid id with no row, or a stub), which
/// `watch` hands to Bun. An invalid id is the engine's 400, after the limit, as in Bun.
fn bun_fetches(call: &Call) -> impl Future<Output = Result<bool, HttpError>> + Send + 'static {
	let row = history_video_id(call).ok().map(|video_id| {
		call.read(move |connection| library_store::video_row(connection, &video_id))
	});

	async move {
		match row {
			Some(row) => Ok(row.await? != Some(false)),
			None => Ok(false),
		}
	}
}

/// `DELETE /api/v1/auth/history/<id>`: `removeVideo` from `HL`.
async fn unwatch(call: Call) -> Result<Reply, HttpError> {
	let video_id = history_video_id(&call)?;
	let user_id = user_id(&call)?;

	call.transaction(move |transaction| {
		let head = library::resolve(transaction, &user_id, "HL", true)?;
		library_store::remove_from_playlist(transaction, &head.id, &video_id)
	})
	.await?;

	Ok(Reply::no_content())
}

// ---------------------------------------------------------------------------
// `notifications`
// ---------------------------------------------------------------------------

/// `POST /api/v1/auth/notifications`: upstream's websub topics, which aren't pushed. 204.
async fn subscribe_topics(_call: Call) -> Result<Reply, HttpError> {
	Ok(Reply::no_content())
}

/// `GET /api/v1/auth/notifications`: the SSE stream isn't served; an open route's 404, for anyone
/// the middleware lets through.
async fn notifications(_call: Call) -> Result<Reply, HttpError> {
	Ok(refusal(StatusCode::NOT_FOUND, "Not found"))
}

// ---------------------------------------------------------------------------
// `playlists`
// ---------------------------------------------------------------------------

/// `GET /api/v1/auth/playlists`: the viewer's playlists but History, without their videos.
async fn list_playlists(call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let heads = call
		.read(move |connection| store::playlists(connection, &user_id))
		.await?;
	let links = links(&call);
	let playlists = heads
		.into_iter()
		.map(|head| docs::playlist(links, head, Vec::new(), 0))
		.collect::<Result<Vec<_>, _>>()?;

	invidious_json(StatusCode::OK, &playlists)
}

/// `bodySchema` of `POST playlists`: `title` and `privacy`, checked in that order (arktype's
/// declaration order).
fn create_fields(input: &body::Js) -> Result<(Option<String>, Option<String>), HttpError> {
	body::object(input)?;
	let title = body::optional_string(input, "title")?;
	let privacy = body::optional_string(input, "privacy")?;

	Ok((title, privacy))
}

/// The fields of `PATCH playlists/<plid>`'s `patchSchema`, in its declaration order.
type PatchFields = (Option<String>, Option<String>, Option<String>);

/// `patchSchema` of `PATCH playlists/<plid>`: `title`, `description` and `privacy`, checked in
/// that order.
fn patch_fields(input: &body::Js) -> Result<PatchFields, HttpError> {
	body::object(input)?;
	let title = body::optional_string(input, "title")?;
	let description = body::optional_string(input, "description")?;
	let privacy = body::optional_string(input, "privacy")?;

	Ok((title, description, privacy))
}

/// `POST /api/v1/auth/playlists` `{ title, privacy }`: a new, empty playlist (201 and its
/// `Location`).
async fn create_playlist(mut call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let input = call.json_body(CREATE_MAX).await?.value;
	let (title, privacy) = create_fields(&input)?;

	let title = checked_title(title.as_deref().unwrap_or_default())?;
	let privacy = docs::parse_privacy(privacy.as_deref()).ok_or_else(invalid_privacy)?;
	let title = library::playlist_title(&title)?;
	let id = library::new_playlist_id()?;
	let now = now_ms(&call);

	let head = {
		let user_id = user_id.clone();
		call.transaction(move |transaction| {
			if library_store::title_taken(transaction, &user_id, &title, None)? {
				return Err(library::title_taken());
			}

			let id = library_store::insert_playlist(
				transaction,
				&id,
				&user_id,
				&title,
				"",
				privacy,
				now,
			)?;

			library::written_head(transaction, &id)
		})
		.await
		.map_err(title_error)?
	};

	let origin = call.origin().to_owned();
	let location = HeaderValue::from_str(&format!("{origin}{PREFIX}playlists/{}", head.id))
		.map_err(HttpError::internal)?;
	let playlist = docs::playlist(links(&call), head.into(), Vec::new(), 0)?;

	Ok(invidious_json(StatusCode::CREATED, &playlist)?.header(header::LOCATION, location))
}

/// `GET /api/v1/auth/playlists/<plid>?page=`: a page of 100 of a playlist the viewer may see.
async fn read_playlist(call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let plid = call.param("plid").unwrap_or_default().to_owned();
	let query = call.query().map(str::to_owned);

	let (head, entries, offset) = call
		.read(move |connection| {
			let head = library::resolve(connection, &user_id, &plid, false)?;
			let page = query_int(query.as_deref(), "page", 1, 100_000, 1)?;
			let offset = (page - 1) * PAGE_SIZE;
			let entries = store::entries(connection, &head.id, offset, PAGE_SIZE)?;

			Ok((head, entries, offset))
		})
		.await?;

	invidious_json(
		StatusCode::OK,
		&docs::playlist(links(&call), head.into(), entries, offset)?,
	)
}

/// `PATCH /api/v1/auth/playlists/<plid>` `{ title, description, privacy }`: 204.
async fn update_playlist(mut call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let plid = call.param("plid").unwrap_or_default().to_owned();

	// Refuse someone else's playlist before reading the body, as upstream does
	{
		let (user_id, plid) = (user_id.clone(), plid.clone());
		call.read(move |connection| library::resolve(connection, &user_id, &plid, true))
			.await?;
	}

	let input = call.json_body(PATCH_MAX).await?.value;
	let (title, description, privacy) = patch_fields(&input)?;

	let title = title.as_deref().map(checked_title).transpose()?;
	let description = description.map(|text| text.replace('\r', ""));
	let privacy = privacy
		.map(|value| docs::parse_privacy(Some(&value)).ok_or_else(invalid_privacy))
		.transpose()?;
	let now = now_ms(&call);

	call.transaction(move |transaction| {
		let head = library::resolve(transaction, &user_id, &plid, true)?;
		library::assert_custom(&head)?;

		let mut set = library_store::PlaylistSet::default();

		if let Some(title) = title {
			let title = library::playlist_title(&title)?;

			if library_store::title_taken(transaction, &user_id, &title, Some(&head.id))? {
				return Err(library::title_taken());
			}

			set.title = Some(title);
		}

		if let Some(description) = description {
			set.description = Some(library::playlist_description(description)?);
		}

		set.privacy = privacy;

		if !set.is_empty() {
			library_store::update_playlist(transaction, &head.id, &set, now)?;
		}

		Ok(())
	})
	.await
	.map_err(title_error)?;

	Ok(Reply::no_content())
}

/// `DELETE /api/v1/auth/playlists/<plid>`: a playlist the viewer made, with its entries.
async fn delete_playlist(call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let plid = call.param("plid").unwrap_or_default().to_owned();

	call.transaction(move |transaction| {
		let head = library::resolve(transaction, &user_id, &plid, true)?;
		library::assert_custom(&head)?;
		library_store::delete_playlist(transaction, &head.id)
	})
	.await?;

	Ok(Reply::no_content())
}

/// `POST /api/v1/auth/playlists/<plid>/videos` `{ videoId }`: the video at the top, or where it
/// already is; 201 with the entry and its `Location` either way.
async fn add_video(mut call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let plid = call.param("plid").unwrap_or_default().to_owned();

	// Refuse someone else's playlist before reading the body, as upstream does
	{
		let (user_id, plid) = (user_id.clone(), plid.clone());
		call.read(move |connection| library::resolve(connection, &user_id, &plid, true))
			.await?;
	}

	let input = call.json_body(VIDEO_MAX).await?;
	body::object(&input.value)?;
	let video_id = body::optional_string(&input.value, "videoId")?;

	let video_id = match video_id {
		Some(id) if is_video_id(&id) => id,
		// The message echoes the id, and `JSON.stringify` writes a lone surrogate back as its
		// escape where this one holds U+FFFD: Bun answers (nothing was spent or written)
		Some(id) if input.lone_surrogates && id.contains('\u{FFFD}') => {
			return Ok(call.forward());
		}
		other => {
			return Err(HttpError::new(
				StatusCode::BAD_REQUEST,
				"INVALID_VIDEO",
				format!("Invalid video id: {}", other.unwrap_or_default()),
			));
		}
	};

	let row = {
		let (user_id, plid, video_id) = (user_id.clone(), plid.clone(), video_id.clone());
		call.read(move |connection| {
			let viewer = library_store::viewer(connection, &user_id)?;
			let head = library::resolve(connection, &user_id, &plid, true)?;
			library::assert_writable(&head, &viewer)?;

			library_store::video_row(connection, &video_id)
		})
		.await?
	};

	// As in `watch`: Bun fetches a video it lacks before it writes
	if row != Some(false) {
		return Ok(call.forward());
	}

	let now = now_ms(&call);
	let outcome = call
		.transaction(move |transaction| {
			let viewer = library_store::viewer(transaction, &user_id)?;
			let head = library::resolve(transaction, &user_id, &plid, true)?;
			library::assert_writable(&head, &viewer)?;

			if !library_store::video_known(transaction, &video_id)? {
				return Ok(Added::Gone);
			}

			if head.kind() == Some(library_store::Kind::History) {
				library_store::record_watch(transaction, &viewer, &video_id, now)?;
			} else {
				library_store::add_to_playlist(transaction, &head.id, &video_id, now)?;
			}

			library::reset_if_liked(transaction, &head)?;

			let entry = store::entry(transaction, &head.id, &video_id)?.ok_or_else(|| {
				HttpError::internal("A video that was just added is in the playlist")
			})?;
			let index = store::entry_index(transaction, &head.id, &entry.rank)?;

			Ok(Added::Done((head, entry, index)))
		})
		.await?;

	let Added::Done((head, entry, index)) = outcome else {
		return Ok(call.forward());
	};

	let origin = call.origin().to_owned();
	let location = HeaderValue::from_str(&format!(
		"{origin}{PREFIX}playlists/{}/videos/{}",
		head.id,
		docs::index_id(&entry.rank)
	))
	.map_err(HttpError::internal)?;
	let document = docs::playlist_entry(links(&call), entry, index)?;
	let reply = invidious_json(StatusCode::CREATED, &document)?.header(header::LOCATION, location);

	Ok(library::liked_changed(reply, &head))
}

/// `DELETE /api/v1/auth/playlists/<plid>/videos/<indexId>`: the entry at that rank; 404 when the
/// playlist has none.
async fn remove_video(call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let plid = call.param("plid").unwrap_or_default().to_owned();
	let rank = docs::parse_index_id(call.param("indexId").unwrap_or_default());

	let head = call
		.transaction(move |transaction| {
			let head = library::resolve(transaction, &user_id, &plid, true)?;
			let video_id = match rank {
				Some(rank) => store::entry_video_id(transaction, &head.id, &rank)?,
				None => None,
			};
			let Some(video_id) = video_id else {
				return Err(HttpError::new(
					StatusCode::NOT_FOUND,
					"NOT_FOUND",
					"Playlist does not contain index",
				));
			};

			library_store::remove_from_playlist(transaction, &head.id, &video_id)?;
			library::reset_if_liked(transaction, &head)?;

			Ok(head)
		})
		.await?;

	Ok(library::liked_changed(Reply::no_content(), &head))
}

// ---------------------------------------------------------------------------
// `subscriptions`
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Subscription {
	author: String,
	author_id: String,
}

/// `GET /api/v1/auth/subscriptions`: the channels, by name as `localeCompare` sorts them.
async fn list_subscriptions(call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let list = call
		.read(move |connection| subscriptions::subscription_list(connection, &user_id))
		.await?;
	let channels: Vec<Subscription> = list
		.into_iter()
		.map(|subscription| Subscription {
			author: subscription.display_name,
			author_id: subscription.channel_id,
		})
		.collect();

	invidious_json(StatusCode::OK, &channels)
}

/// The `subscriptions/[ucid]` channel id: 400 `Invalid channel id`.
fn channel_id(call: &Call) -> Result<String, HttpError> {
	call.param("ucid")
		.filter(|id| is_channel_id(id))
		.map(str::to_owned)
		.ok_or_else(|| bad_request("Invalid channel id"))
}

/// `POST /api/v1/auth/subscriptions/<ucid>`: the id is checked here; Bun subscribes (see the
/// module docs).
async fn subscribe(call: Call) -> Result<Reply, HttpError> {
	channel_id(&call)?;

	Ok(call.forward())
}

/// `DELETE /api/v1/auth/subscriptions/<ucid>`: 204, subscribed or not.
async fn unsubscribe(call: Call) -> Result<Reply, HttpError> {
	let user_id = user_id(&call)?;
	let channel_id = channel_id(&call)?;

	call.write(move |connection| {
		Ok(subscriptions::unsubscribe_from_channel(
			connection,
			&user_id,
			&channel_id,
		)?)
	})
	.await?;

	Ok(Reply::no_content())
}

#[cfg(test)]
mod tests;
