//! `cache-prune`: the port of `packages/app/src/features/library/server/prune-cache.ts` (DATA-5),
//! which deletes cached YouTube data nobody needs. It removes exactly what the app's job removes:
//!
//! 1. `video_details` rows fetched more than 7 days ago, 500 per statement.
//! 2. `comment_lists` fetched more than 14 days ago (their `comment_list_items` cascade), 500 at a
//!    time, then the `comments` no list references, paged by id, 500 at a time.
//! 3. Channels nobody subscribes to whose `coalesce(refreshedAt, createdAt)` is more than 30 days
//!    old, 100 per page in id order, skipping ids that `feed_feedback`, `hidden_channels`,
//!    `hidden_videos` or `feed_events` name. For each: its videos that no playlist, feed feedback,
//!    hidden video, feed event or non-zero rating references (with their zero-value ratings and
//!    details first, since `video_ratings` has no `ON DELETE`), then the channel row once nothing
//!    references it and no video points at it.
//!
//! It logs and counts as the app does: `[jobs] cache-prune: video_details=… comment_lists=… comments=…
//! videos=… channels=…` and `[jobs] cache-prune: count=… requests=0 ms=…` when it deleted anything,
//! and `sousvide_cache_pruned_rows_total{table}` for each of the five tables.
//!
//! # How it stays out of the way
//!
//! The app's job ran on Bun's event loop: every query blocked it, and one channel's 497-video
//! transaction rechecked each video with correlated lookups that, without an index on
//! `playlist_videos(videoId)` or `feed_events(videoId)`, skip-scan those tables once per video
//! (audit 22: ~2 ms a video on the benchmark database, so ~250 ms for 100 videos, all of it while
//! holding SQLite's write lock). Here:
//!
//! - Every query runs on tokio's blocking pool through [`Database`]; reads go to a read-only
//!   connection and never hold the write lock.
//! - Which videos may go is decided first on a reader, then rechecked under the lock: the recheck
//!   tests a whole batch at once ([`PRUNABLE_VIDEOS`]: one scan of each referencing table per batch,
//!   instead of one lookup per video), so a concurrent reference added between the two is still
//!   honoured.
//! - Writes are short `BEGIN IMMEDIATE` transactions. A batch of videos is sized so its transaction
//!   holds the lock for about [`WRITE_BUDGET`]: deleting a video costs a foreign-key check of
//!   `playlist_videos` per row, so the batch size adapts to what the last batch cost (at most 497
//!   videos, as the app's chunks).
//! - Between two transactions the lock stays free for at least as long as the last one held it, so a
//!   Bun write waiting for it gets in instead of being starved ([`WriteLocks`]).
//!
//! The run's report includes `longestWriteMs`, the longest the job held the write lock at once.

use std::collections::HashSet;
use std::io::Write as _;
use std::sync::Arc;
use std::time::{Duration, Instant};

use rusqlite::{Connection, Transaction, TransactionBehavior, params};
use serde_json::{Map, Value};

use super::{CounterAdd, JobError, JobReport};
use crate::db::{Database, DbError};

/// One day in milliseconds.
pub(crate) const DAY_MS: i64 = 86_400_000;

/// `video_details` older than this are dropped (refetched on demand).
const DETAILS_TTL_MS: i64 = 7 * DAY_MS;

/// A comment list nobody opened or refreshed this long is dropped; it is imported again on demand.
const COMMENT_LISTS_TTL_MS: i64 = 14 * DAY_MS;

/// How long a channel must have gone without a refresh (and without subscribers) to be pruned.
const CHANNEL_IDLE_MS: i64 = 30 * DAY_MS;

/// Rows per delete statement and per comment page: the app's `SQLITE_VAR_LIMIT`.
const BATCH_SIZE: usize = 500;

/// Channels per selection page, as the app's.
const CHANNEL_PAGE: usize = 100;

/// The most videos one transaction deletes: the app's chunk size (it reserved three bindings).
const MAX_VIDEO_BATCH: usize = BATCH_SIZE - 3;

/// The first video batch of a channel, before the run has measured what a video costs.
const FIRST_VIDEO_BATCH: usize = 2;

/// The least time the job leaves the write lock free after a transaction (see [`WriteLocks`]).
const MIN_GAP: Duration = Duration::from_millis(10);

/// About how long one video batch may hold the write lock. A batch whose fixed cost (the reference
/// check) alone exceeds half of this holds it for at most twice that check.
pub const WRITE_BUDGET: Duration = Duration::from_millis(20);

const DELETE_VIDEO_DETAILS: &str = "DELETE FROM video_details WHERE videoId IN \
	(SELECT videoId FROM video_details WHERE fetchedAt < ?1 LIMIT ?2)";

const DELETE_COMMENT_LISTS: &str = "DELETE FROM comment_lists WHERE rowid IN \
	(SELECT rowid FROM comment_lists WHERE fetchedAt < ?1 LIMIT ?2)";

const UNREFERENCED_COMMENTS: &str = "SELECT id FROM comments WHERE id > ?1 AND NOT EXISTS \
	(SELECT 1 FROM comment_list_items WHERE comment_list_items.commentId = comments.id) \
	ORDER BY id LIMIT ?2";

const DELETE_UNREFERENCED_COMMENTS: &str = "DELETE FROM comments \
	WHERE id IN (SELECT value FROM json_each(?1)) AND NOT EXISTS \
	(SELECT 1 FROM comment_list_items WHERE comment_list_items.commentId = comments.id)";

const IDLE_CHANNELS: &str = "SELECT id FROM channels \
	WHERE id > ?1 AND coalesce(refreshedAt, createdAt) < ?2 \
	AND NOT EXISTS (SELECT 1 FROM subscriptions WHERE subscriptions.channelId = channels.id) \
	ORDER BY id LIMIT ?3";

/// The app's `channelPrunable` plus "no video left", for channel `?1` and idle cutoff `?2`.
const CHANNEL_PRUNABLE: &str = "id = ?1 AND coalesce(refreshedAt, createdAt) < ?2 \
	AND NOT EXISTS (SELECT 1 FROM subscriptions WHERE subscriptions.channelId = channels.id) \
	AND NOT EXISTS (SELECT 1 FROM feed_feedback WHERE feed_feedback.targetId = channels.id) \
	AND NOT EXISTS (SELECT 1 FROM hidden_channels WHERE hidden_channels.channelId = channels.id) \
	AND NOT EXISTS (SELECT 1 FROM feed_events WHERE feed_events.channelId = channels.id) \
	AND NOT EXISTS (SELECT 1 FROM videos WHERE videos.channelId = channels.id)";

/// Which of the videos in the JSON array `?1` the app's `videoPrunable` lets go, for channel `?2` and
/// idle cutoff `?3`: the channel guard (idle, unsubscribed, not named by feedback, a hidden channel
/// or a feed event), and for each video no playlist entry, feed feedback, hidden video, feed event or
/// non-zero rating.
///
/// The per-video conditions are set-based: each `NOT IN` scans its table once for the whole batch
/// (the unary `+` keeps SQLite from turning `videoId IN (…)` into a skip-scan of the
/// `(playlistId, videoId)` key, one per video). Every column compared is `NOT NULL`, so `NOT IN`
/// means `NOT EXISTS`.
pub const PRUNABLE_VIDEOS: &str = "SELECT v.id FROM videos v \
	WHERE v.id IN (SELECT value FROM json_each(?1)) AND v.channelId = ?2 \
	AND EXISTS (SELECT 1 FROM channels c WHERE c.id = ?2 AND coalesce(c.refreshedAt, c.createdAt) < ?3 \
		AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.channelId = c.id) \
		AND NOT EXISTS (SELECT 1 FROM feed_feedback f WHERE f.targetId = c.id) \
		AND NOT EXISTS (SELECT 1 FROM hidden_channels h WHERE h.channelId = c.id) \
		AND NOT EXISTS (SELECT 1 FROM feed_events e WHERE e.channelId = c.id)) \
	AND v.id NOT IN (SELECT p.videoId FROM playlist_videos p \
		WHERE +p.videoId IN (SELECT value FROM json_each(?1))) \
	AND v.id NOT IN (SELECT f.targetId FROM feed_feedback f \
		WHERE +f.targetId IN (SELECT value FROM json_each(?1))) \
	AND v.id NOT IN (SELECT h.videoId FROM hidden_videos h \
		WHERE +h.videoId IN (SELECT value FROM json_each(?1))) \
	AND v.id NOT IN (SELECT e.videoId FROM feed_events e \
		WHERE +e.videoId IN (SELECT value FROM json_each(?1))) \
	AND v.id NOT IN (SELECT r.videoId FROM video_ratings r \
		WHERE +r.videoId IN (SELECT value FROM json_each(?1)) AND r.value <> 0) \
	ORDER BY v.id";

/// What one run deleted, per table.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Pruned {
	pub video_details: u64,
	pub comment_lists: u64,
	pub comments: u64,
	pub videos: u64,
	pub channels: u64,
}

impl Pruned {
	/// Every row deleted: what the app's `tick` logs as `count`.
	#[must_use]
	pub fn count(&self) -> u64 {
		self.video_details + self.comment_lists + self.comments + self.videos + self.channels
	}
}

/// The job's write transactions, one after the other, and how long each held SQLite's write lock.
/// Shared with `feed-events-prune`.
///
/// Short transactions alone don't let Bun in: a connection that finds the lock taken polls for it,
/// sleeping 1, 2, 5, 10, 15, 20, 25 … up to 100 ms between tries (SQLite's busy handler under
/// `busy_timeout`), so a job that takes the lock again right after each commit can keep it out for the
/// whole run. Before each transaction this waits until the lock has been free for as long as the last
/// one held it, and at least [`MIN_GAP`]: a writer that started waiting during that hold has slept
/// less than that between tries, so it gets the lock in the gap. The job holds the lock at most about
/// half the time.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct WriteLocks {
	pub transactions: u64,
	pub longest: Duration,
	pub total: Duration,
	/// The last transaction's hold.
	pub last: Duration,
	/// When the last transaction committed.
	released: Option<Instant>,
}

impl WriteLocks {
	/// Runs `work` in one `BEGIN IMMEDIATE` transaction on the writer (on the blocking pool) and
	/// records how long it held the lock: from the moment `BEGIN IMMEDIATE` got it to the commit.
	pub(crate) async fn run<T>(
		&mut self,
		database: &Database,
		work: impl FnOnce(&Transaction<'_>) -> Result<T, DbError> + Send + 'static,
	) -> Result<T, DbError>
	where
		T: Send + 'static,
	{
		if let Some(released) = self.released {
			let gap = self.last.max(MIN_GAP);

			if let Some(wait) = gap.checked_sub(released.elapsed()) {
				tokio::time::sleep(wait).await;
			}
		}

		let (value, held) = database
			.write(move |connection: &mut Connection| {
				let transaction =
					connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
				let start = Instant::now();
				let value = work(&transaction)?;
				transaction.commit()?;
				Ok::<_, DbError>((value, start.elapsed()))
			})
			.await?;

		self.released = Some(Instant::now());
		self.transactions += 1;
		self.total += held;
		self.longest = self.longest.max(held);
		self.last = held;
		Ok(value)
	}

	/// `writeTransactions`, `longestWriteMs` and `writeMs` for a run's stats.
	pub(crate) fn report(&self, stats: &mut Map<String, Value>) {
		stats.insert("writeTransactions".into(), self.transactions.into());
		stats.insert("longestWriteMs".into(), millis(self.longest));
		stats.insert("writeMs".into(), millis(self.total));
	}
}

/// A duration in milliseconds, to two decimals.
pub(crate) fn millis(duration: Duration) -> Value {
	Value::from((duration.as_secs_f64() * 100_000.0).round() / 100.0)
}

/// A clock reading as SQLite compares it (the app binds `Date`s as `getTime()` milliseconds).
pub(crate) fn sql_ms(ms: u64) -> i64 {
	i64::try_from(ms).unwrap_or(i64::MAX)
}

/// A `LIMIT` binding.
pub(crate) fn sql_limit(rows: usize) -> i64 {
	i64::try_from(rows).unwrap_or(i64::MAX)
}

/// `ids` as a JSON array, for `json_each(?)`: one binding for any number of ids.
pub(crate) fn json_array<T: Clone + Into<Value>>(ids: &[T]) -> String {
	Value::Array(ids.iter().cloned().map(Into::into).collect()).to_string()
}

fn count(changes: usize) -> u64 {
	u64::try_from(changes).unwrap_or(u64::MAX)
}

/// Writes one line to stdout, as the app's `invariant.log`.
pub(crate) fn log(message: std::fmt::Arguments<'_>) {
	let _ = writeln!(std::io::stdout().lock(), "{message}");
}

/// The job's name, and its feature `jobs:cache-prune`.
pub const NAME: &str = "cache-prune";

/// Daily, as the app registers it.
pub const INTERVAL: std::time::Duration = std::time::Duration::from_hours(24);

/// Runs `cache-prune` as of `now_ms` (milliseconds since the epoch).
///
/// # Errors
///
/// The first database error; what earlier batches deleted stays deleted, as in the app.
pub async fn run(database: &Database, now_ms: u64) -> Result<JobReport, JobError> {
	let started = Instant::now();
	let (pruned, locks) = prune(database, now_ms).await?;
	let count = pruned.count();
	let ms = started.elapsed().as_millis();

	if count > 0 {
		log(format_args!(
			"[jobs] cache-prune: video_details={} comment_lists={} comments={} videos={} channels={}",
			pruned.video_details,
			pruned.comment_lists,
			pruned.comments,
			pruned.videos,
			pruned.channels
		));
		// The app's `tick()` line; the engine makes no YouTube requests here
		log(format_args!(
			"[jobs] cache-prune: count={count} requests=0 ms={ms}"
		));
	}

	let mut stats = Map::new();
	stats.insert("count".into(), count.into());
	stats.insert("videoDetails".into(), pruned.video_details.into());
	stats.insert("commentLists".into(), pruned.comment_lists.into());
	stats.insert("comments".into(), pruned.comments.into());
	stats.insert("videos".into(), pruned.videos.into());
	stats.insert("channels".into(), pruned.channels.into());
	locks.report(&mut stats);

	let counter = |table: &str, value| CounterAdd {
		name: "sousvide_cache_pruned_rows_total",
		labels: vec![("table", table.to_owned())],
		value,
	};

	// Both jobs log their own lines, as the app's do, so the runner's count line stays quiet
	Ok(JobReport {
		count: 0,
		details: Vec::new(),
		stats,
		counters: vec![
			counter("video_details", pruned.video_details),
			counter("comment_lists", pruned.comment_lists),
			counter("comments", pruned.comments),
			counter("videos", pruned.videos),
			counter("channels", pruned.channels),
		],
	})
}

/// The job's deletions without its log lines and report: what was deleted, and how the write lock
/// was held.
///
/// # Errors
///
/// As [`run`].
pub(crate) async fn prune(
	database: &Database,
	now_ms: u64,
) -> Result<(Pruned, WriteLocks), DbError> {
	let now = sql_ms(now_ms);
	let mut locks = WriteLocks::default();
	let mut pruned = Pruned {
		video_details: prune_video_details(database, &mut locks, now - DETAILS_TTL_MS).await?,
		comment_lists: prune_comment_lists(database, &mut locks, now - COMMENT_LISTS_TTL_MS)
			.await?,
		..Pruned::default()
	};
	pruned.comments = prune_unreferenced_comments(database, &mut locks).await?;

	let idle_cutoff = now - CHANNEL_IDLE_MS;
	let protected = Arc::new(protected_ids(database).await?);
	warm_foreign_keys(database).await?;
	let mut cursor = String::new();
	// What the last video batch taught about this database carries over to the next channel
	let mut batch = FIRST_VIDEO_BATCH;

	loop {
		let after = cursor.clone();
		let page = database
			.read(move |connection| {
				let mut statement = connection.prepare_cached(IDLE_CHANNELS)?;
				let rows = statement
					.query_map(
						params![after, idle_cutoff, sql_limit(CHANNEL_PAGE)],
						|row| row.get(0),
					)?
					.collect::<Result<Vec<String>, _>>()?;
				Ok::<_, DbError>(rows)
			})
			.await?;

		for id in &page {
			if protected.contains(id) {
				continue;
			}

			let (videos, channels) = prune_channel(
				database,
				&mut locks,
				&mut batch,
				id,
				&protected,
				idle_cutoff,
			)
			.await?;
			pruned.videos += videos;
			pruned.channels += channels;
		}

		match page.last() {
			Some(last) if page.len() == CHANNEL_PAGE => cursor.clone_from(last),
			_ => break,
		}
	}

	Ok((pruned, locks))
}

/// Deletes expired `video_details` rows, one statement (and transaction) per 500.
async fn prune_video_details(
	database: &Database,
	locks: &mut WriteLocks,
	cutoff: i64,
) -> Result<u64, DbError> {
	let mut total = 0;

	loop {
		let changes = locks
			.run(database, move |tx| {
				Ok(tx
					.prepare_cached(DELETE_VIDEO_DETAILS)?
					.execute(params![cutoff, sql_limit(BATCH_SIZE)])?)
			})
			.await?;
		total += count(changes);

		if changes < BATCH_SIZE {
			return Ok(total);
		}
	}
}

/// Deletes comment lists fetched before `cutoff` (their items cascade), 500 per transaction.
async fn prune_comment_lists(
	database: &Database,
	locks: &mut WriteLocks,
	cutoff: i64,
) -> Result<u64, DbError> {
	let mut total = 0;

	loop {
		let changes = locks
			.run(database, move |tx| {
				Ok(tx
					.prepare_cached(DELETE_COMMENT_LISTS)?
					.execute(params![cutoff, sql_limit(BATCH_SIZE)])?)
			})
			.await?;
		total += count(changes);

		if changes < BATCH_SIZE {
			return Ok(total);
		}
	}
}

/// Deletes the comments no list references, paging through ids on a reader so a run doesn't rescan
/// the comments that stay; each delete rechecks under the lock that the comment is still
/// unreferenced.
async fn prune_unreferenced_comments(
	database: &Database,
	locks: &mut WriteLocks,
) -> Result<u64, DbError> {
	let mut total = 0;
	let mut cursor = String::new();

	loop {
		let page = database
			.read(move |connection| {
				let mut statement = connection.prepare_cached(UNREFERENCED_COMMENTS)?;
				let rows = statement
					.query_map(params![cursor, sql_limit(BATCH_SIZE)], |row| row.get(0))?
					.collect::<Result<Vec<String>, _>>()?;
				Ok::<_, DbError>(rows)
			})
			.await?;

		let Some(last) = page.last().cloned() else {
			return Ok(total);
		};
		let ids = json_array(&page);

		total += count(
			locks
				.run(database, move |tx| {
					Ok(tx
						.prepare_cached(DELETE_UNREFERENCED_COMMENTS)?
						.execute([ids])?)
				})
				.await?,
		);

		if page.len() < BATCH_SIZE {
			return Ok(total);
		}

		cursor = last;
	}
}

/// Ids of channels and videos that user-owned feedback points at without a foreign key
/// (`feed_feedback.targetId` holds either kind; feed event ids are logical references). Only a
/// pre-filter: every delete rechecks live references.
async fn protected_ids(database: &Database) -> Result<HashSet<String>, DbError> {
	database
		.read(|connection| {
			let mut ids = HashSet::new();

			for sql in [
				"SELECT targetId FROM feed_feedback",
				"SELECT channelId FROM hidden_channels",
				"SELECT videoId FROM hidden_videos",
			] {
				let mut statement = connection.prepare(sql)?;
				let mut rows = statement.query([])?;

				while let Some(row) = rows.next()? {
					ids.insert(row.get(0)?);
				}
			}

			let mut statement =
				connection.prepare("SELECT DISTINCT videoId, channelId FROM feed_events")?;
			let mut rows = statement.query([])?;

			while let Some(row) = rows.next()? {
				ids.insert(row.get(0)?);
				ids.insert(row.get(1)?);
			}

			Ok(ids)
		})
		.await
}

/// Reads, on a reader, the tables whose foreign keys to `videos` SQLite checks or cascades by a full
/// scan for every video deleted (none of them has an index starting with `videoId`). Their pages are
/// then in the OS cache when the first batch deletes under the lock, instead of being read from disk
/// while Bun waits (40–70 ms on the benchmark database just after a restart, against ~1 ms warm).
async fn warm_foreign_keys(database: &Database) -> Result<(), DbError> {
	database
		.read(|connection| {
			for table in ["playlist_videos", "video_ratings", "feed_recommendations"] {
				connection.query_row(
					&format!("SELECT count(*) FROM {table} NOT INDEXED"),
					[],
					|row| row.get::<_, i64>(0),
				)?;
			}

			Ok(())
		})
		.await
}

/// Which of `videos` may go (see [`PRUNABLE_VIDEOS`]), on any connection.
fn prunable_videos(
	connection: &Connection,
	videos: &[String],
	channel: &str,
	idle_cutoff: i64,
) -> Result<Vec<String>, DbError> {
	let mut statement = connection.prepare_cached(PRUNABLE_VIDEOS)?;
	let rows = statement
		.query_map(params![json_array(videos), channel, idle_cutoff], |row| {
			row.get(0)
		})?
		.collect::<Result<Vec<String>, _>>()?;
	Ok(rows)
}

/// Deletes one channel's unreferenced videos in short transactions, then the channel row itself if
/// nothing references it any more. Returns the videos and channels deleted.
async fn prune_channel(
	database: &Database,
	locks: &mut WriteLocks,
	size: &mut usize,
	channel: &str,
	protected: &Arc<HashSet<String>>,
	idle_cutoff: i64,
) -> Result<(u64, u64), DbError> {
	// Decided on a reader first, without the lock: the channel's videos minus the pre-filter, then
	// minus what the full reference check keeps
	let candidates = {
		let channel = channel.to_owned();
		let protected = Arc::clone(protected);

		database
			.read(move |connection| {
				let mut statement = connection
					.prepare_cached("SELECT id FROM videos WHERE channelId = ?1 ORDER BY id")?;
				let mut ids = statement
					.query_map([&channel], |row| row.get(0))?
					.collect::<Result<Vec<String>, _>>()?;
				ids.retain(|id| !protected.contains(id));
				let mut candidates = Vec::new();

				for chunk in ids.chunks(MAX_VIDEO_BATCH) {
					candidates.extend(prunable_videos(connection, chunk, &channel, idle_cutoff)?);
				}

				Ok::<_, DbError>(candidates)
			})
			.await?
	};

	let mut videos = 0;
	let mut rest = candidates.as_slice();

	while !rest.is_empty() {
		let (batch, after) = rest.split_at((*size).min(rest.len()));
		rest = after;
		let batch = batch.to_vec();
		let owner = channel.to_owned();

		let (deleted, checked) = locks
			.run(database, move |tx| {
				delete_videos(tx, &batch, &owner, idle_cutoff)
			})
			.await?;
		videos += deleted;
		*size = next_batch_size(*size, deleted, checked, locks.last);
	}

	// Only when no subscription and no remaining video points at it. Both are also foreign keys, so
	// a mistake here fails loudly instead of orphaning rows.
	let prunable = {
		let channel = channel.to_owned();

		database
			.read(move |connection| {
				Ok::<_, DbError>(
					connection
						.prepare_cached(&format!(
							"SELECT EXISTS (SELECT 1 FROM channels WHERE {CHANNEL_PRUNABLE})"
						))?
						.query_row(params![channel, idle_cutoff], |row| row.get::<_, bool>(0))?,
				)
			})
			.await?
	};

	let channels = if prunable {
		let channel = channel.to_owned();

		count(
			locks
				.run(database, move |tx| {
					Ok(tx
						.prepare_cached(&format!("DELETE FROM channels WHERE {CHANNEL_PRUNABLE}"))?
						.execute(params![channel, idle_cutoff])?)
				})
				.await?,
		)
	} else {
		0
	};

	Ok((videos, channels))
}

/// Under the lock: rechecks `batch` and deletes the videos that may still go, their zero-value
/// ratings (the foreign key has no `ON DELETE`) and their details first. Returns the videos deleted
/// and how long the recheck took.
pub(crate) fn delete_videos(
	tx: &Transaction<'_>,
	batch: &[String],
	channel: &str,
	idle_cutoff: i64,
) -> Result<(u64, Duration), DbError> {
	let start = Instant::now();
	let doomed = prunable_videos(tx, batch, channel, idle_cutoff)?;
	let checked = start.elapsed();

	if doomed.is_empty() {
		return Ok((0, checked));
	}

	let ids = json_array(&doomed);

	tx.prepare_cached(
		"DELETE FROM video_ratings WHERE videoId IN (SELECT value FROM json_each(?1))",
	)?
	.execute([&ids])?;
	tx.prepare_cached(
		"DELETE FROM video_details WHERE videoId IN (SELECT value FROM json_each(?1))",
	)?
	.execute([&ids])?;
	let deleted = tx
		.prepare_cached("DELETE FROM videos WHERE id IN (SELECT value FROM json_each(?1))")?
		.execute([&ids])?;

	Ok((count(deleted), checked))
}

/// The next batch's size, from what the last one cost: its reference check (a fixed cost per
/// batch) and the rest of its hold divided by the videos it deleted. Aims at [`WRITE_BUDGET`], or
/// twice the check when the check alone takes more than half of it.
fn next_batch_size(current: usize, deleted: u64, checked: Duration, held: Duration) -> usize {
	if deleted == 0 {
		return current;
	}

	let per_video = held.saturating_sub(checked).as_nanos() / u128::from(deleted);
	let target = WRITE_BUDGET.max(checked * 2);
	let room = target.saturating_sub(checked).as_nanos();

	if per_video == 0 {
		return MAX_VIDEO_BATCH;
	}

	usize::try_from(room / per_video)
		.unwrap_or(MAX_VIDEO_BATCH)
		.clamp(1, MAX_VIDEO_BATCH)
}

#[cfg(test)]
pub(crate) mod tests;
