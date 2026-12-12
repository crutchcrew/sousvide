//! `api:subscriptions`: the viewer's subscriptions (`/api/subscriptions/**`) and the home feed's
//! click beacon (`POST /api/feed/click`).
//!
//! Ports `pages/api/subscriptions/index.ts`, `pages/api/subscriptions/[channelId].ts`,
//! `pages/api/feed/click.ts`, `getSubscriptionList` (`server/user.ts`), `unsubscribeFromChannel`
//! (`features/account/server.ts`) and `recordClick` (`features/feed/server/metrics.ts`).
//!
//! - **Subscribing stays in Bun.** `subscribeToChannel` asks `getChannelInfo` for the channel's
//!   name, handle and avatar before it writes anything, and answers with them. That is a YouTube
//!   fetch, or Bun's in-memory `channel:info:<id>` entry (24 h, served stale for 24 h more), which
//!   the engine can't see. So `PUT` settles what needs no YouTube (CSRF, identity, the id) and
//!   hands every valid request to Bun, whose route also starts `refreshChannelNow` as before.
//! - **No invalidation.** Bun's own handlers drop nothing after these writes, and nothing needs
//!   dropping: the feed pools key themselves by the subscription list they read per request (their
//!   signature), the sidebar and pages read `subscriptions` per request, and the click's signals
//!   (`feed:skipped-channels`, `feed:source-ctr`) age out on their own TTLs as after Bun's writes.
//! - **No limit:** none of the routes declares one or calls `checkLimits`.

mod click;

use std::sync::LazyLock;

use http::Method;
use icu_collator::options::CollatorOptions;
use icu_collator::{CollatorBorrowed, CollatorPreferences};
use rusqlite::{Connection, OptionalExtension as _, params};
use serde::Serialize;

use crate::api::json::IsoDate;
use crate::api::params::{channel_id_param, video_id_param};
use crate::api::urls::signed_avatar_url;
use crate::api::{Call, HttpError, Reply, Route};

pub use click::{ClickBody, parse_click};

/// The click beacon's body cap (`parseJson(…, { maxBytes: 256 })`).
const CLICK_MAX_BYTES: usize = 256;

/// The routes, in the order of the TS files.
#[must_use]
pub fn routes() -> Vec<Route> {
	vec![
		Route::new(
			Method::GET,
			"/api/subscriptions",
			"/api/subscriptions",
			list,
		)
		.user()
		.no_store(),
		Route::new(
			Method::PUT,
			"/api/subscriptions/{channelId}",
			"/api/subscriptions/[channelId]",
			subscribe,
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/subscriptions/{channelId}",
			"/api/subscriptions/[channelId]",
			unsubscribe,
		)
		.user()
		.no_store(),
		Route::new(Method::POST, "/api/feed/click", "/api/feed/click", click)
			.user()
			.no_store(),
	]
}

/// A subscription as `getSubscriptionList` reads it, `avatarUrl` as stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Subscription {
	pub channel_id: String,
	pub handle: Option<String>,
	pub display_name: String,
	pub avatar_url: Option<String>,
	pub subscribed_at: i64,
}

/// `NativeSubscription`, in the TS object's key order.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeSubscription {
	id: String,
	name: String,
	handle: Option<String>,
	avatar: Option<String>,
	subscribed_at: IsoDate,
}

#[derive(Serialize)]
struct Channels {
	channels: Vec<NativeSubscription>,
}

/// `String.prototype.localeCompare` as Bun runs it: ICU with the `en-US` default locale (whatever
/// `LANG` says), which collates as the root locale, at tertiary strength.
static COLLATOR: LazyLock<Option<CollatorBorrowed<'static>>> = LazyLock::new(|| {
	CollatorBorrowed::try_new(CollatorPreferences::default(), CollatorOptions::default()).ok()
});

/// `getSubscriptionList`: the user's subscriptions with their channel's stored name, handle and
/// avatar, sorted by name with `localeCompare`.
///
/// The TS reads `subscriptions` joined to `channels` ordered by title, then the same `channels`
/// rows again through `getChannelsInfo(…, { fetch: false })`, which never fetches and answers each
/// row as stored. One query reads both here; the stable sort starts from the same SQL order, so
/// names that collate equal keep it.
pub fn subscription_list(
	connection: &Connection,
	user_id: &str,
) -> Result<Vec<Subscription>, HttpError> {
	let mut subscriptions = connection
		.prepare_cached(
			r#"select "subscriptions"."channelId", "channels"."title", "channels"."handle", "channels"."avatarUrl", "subscriptions"."createdAt" from "subscriptions" inner join "channels" on "channels"."id" = "subscriptions"."channelId" where "subscriptions"."userId" = ? order by "channels"."title" asc"#,
		)?
		.query_map([user_id], |row| {
			Ok(Subscription {
				channel_id: row.get(0)?,
				display_name: row.get(1)?,
				handle: row.get(2)?,
				avatar_url: row.get(3)?,
				subscribed_at: row.get(4)?,
			})
		})?
		.collect::<rusqlite::Result<Vec<_>>>()?;

	let collator = COLLATOR
		.as_ref()
		.ok_or_else(|| HttpError::internal("the root collation data is missing"))?;

	// A sort key compares bytewise as `compare` compares its string, so each name is collated once
	// rather than in every comparison (~2 500 of them for 300 names). The sort is stable.
	subscriptions.sort_by_cached_key(|subscription| {
		let mut key = Vec::new();
		let Ok(()) = collator.write_sort_key_to(&subscription.display_name, &mut key);
		key
	});

	Ok(subscriptions)
}

/// `unsubscribeFromChannel`.
pub fn unsubscribe_from_channel(
	connection: &Connection,
	user_id: &str,
	channel_id: &str,
) -> rusqlite::Result<()> {
	connection
		.prepare_cached(r#"delete from "subscriptions" where ("subscriptions"."userId" = ? and "subscriptions"."channelId" = ?)"#)?
		.execute(params![user_id, channel_id])?;

	Ok(())
}

/// The impression a click lands on: the user's latest unclicked one of the video.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Impression {
	pub id: i64,
	pub source: String,
	pub position: i64,
	pub shown_at: i64,
}

/// `positionBucket`: 0 for positions 0–3, 1 for 4–11, 2 after.
#[must_use]
pub fn position_bucket(position: i64) -> i64 {
	if position <= 3 {
		0
	} else if position <= 11 {
		1
	} else {
		2
	}
}

/// `dayKey`: the Unix day of a time in milliseconds.
#[must_use]
pub fn day_key(ms: i64) -> i64 {
	ms.div_euclid(86_400_000)
}

/// `recordClick`: sets `clickedAt` on the user's latest unclicked impression of the video and
/// counts the click in that impression's day, source and position bucket. `false` when there is no
/// such impression (nothing is written).
///
/// Bun reads the impression and writes in one synchronous run, which no other request can
/// interleave; here the read is inside the `BEGIN IMMEDIATE` transaction for the same reason (two
/// clicks at once must not both claim one impression).
pub fn record_click(
	connection: &Connection,
	user_id: &str,
	video_id: &str,
	now_ms: i64,
) -> rusqlite::Result<bool> {
	let impression = connection
		.prepare_cached(r#"select "id", "source", "position", "shownAt" from "feed_events" where ("feed_events"."userId" = ? and "feed_events"."videoId" = ? and "feed_events"."clickedAt" is null) order by "feed_events"."shownAt" desc"#)?
		.query_row(params![user_id, video_id], |row| {
			Ok(Impression {
				id: row.get(0)?,
				source: row.get(1)?,
				position: row.get(2)?,
				shown_at: row.get(3)?,
			})
		})
		.optional()?;

	let Some(impression) = impression else {
		return Ok(false);
	};

	connection
		.prepare_cached(r#"update "feed_events" set "clickedAt" = ? where "feed_events"."id" = ?"#)?
		.execute(params![now_ms, impression.id])?;
	connection
		.prepare_cached(r#"insert into "feed_metrics_daily" ("day", "source", "positionBucket", "impressions", "clicks") values (?, ?, ?, ?, ?) on conflict ("day", "source", "positionBucket") do update set "clicks" = "feed_metrics_daily"."clicks" + 1"#)?
		.execute(params![
			day_key(impression.shown_at),
			impression.source,
			position_bucket(impression.position),
			0,
			1
		])?;

	Ok(true)
}

/// `GET /api/subscriptions`.
async fn list(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let subscriptions = call
		.read(move |connection| subscription_list(connection, &user_id))
		.await?;

	let channels = subscriptions
		.into_iter()
		.map(|subscription| {
			Ok(NativeSubscription {
				avatar: signed_avatar_url(
					call.media_urls(),
					call.origin(),
					subscription.avatar_url.as_deref(),
					call.now_s(),
				)?,
				id: subscription.channel_id,
				name: subscription.display_name,
				handle: subscription.handle,
				subscribed_at: IsoDate(subscription.subscribed_at),
			})
		})
		.collect::<Result<Vec<_>, HttpError>>()?;

	Reply::json(&Channels { channels })
}

/// `PUT /api/subscriptions/<channelId>`: the id is checked here; Bun subscribes (see the module
/// docs: it needs the channel's metadata from YouTube or its own memory).
async fn subscribe(call: Call) -> Result<Reply, HttpError> {
	call.user()?;
	channel_id_param(call.param("channelId"))?;

	Ok(call.forward())
}

/// `DELETE /api/subscriptions/<channelId>`. Idempotent, 204.
async fn unsubscribe(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let channel_id = channel_id_param(call.param("channelId"))?;

	call.write(move |connection| Ok(unsubscribe_from_channel(connection, &user_id, &channel_id)?))
		.await?;

	Ok(Reply::no_content())
}

/// `POST /api/feed/click`, `{ videoId }`. 204 whether or not an impression matched.
async fn click(mut call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let bytes = call.body_bytes(CLICK_MAX_BYTES).await?;
	let ClickBody { video_id } = parse_click(&bytes)?;
	let video_id = video_id_param(video_id.as_deref())?;
	let now = i64::try_from(call.now_ms()).unwrap_or(i64::MAX);

	call.transaction(move |transaction| Ok(record_click(transaction, &user_id, &video_id, now)?))
		.await?;

	Ok(Reply::no_content())
}

#[cfg(test)]
mod tests;
