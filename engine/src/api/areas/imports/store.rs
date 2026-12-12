//! Saving what an import read: `features/import/server/store.ts` and `history-cap.ts`, statement for
//! statement (drizzle's SQL, one row per statement), in the same transactions: at most 200 rows
//! each, `BEGIN IMMEDIATE`, the writer let go between them so other writes go ahead.
//!
//! Unlike the TS, a save stops between two transactions once the user cancels the import
//! (`DELETE /api/imports/status`): what was committed stays, as after a failed chunk, and the
//! history is still re-ranked. Bun has no such stop (its save always ends, and the cancel only
//! stops the warm-up), so the counts say what happened: `added` and `existing` cover the rows the
//! save reached, and `unsaved` the rows it never wrote.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension as _, Transaction, TransactionBehavior, params};

use super::error::ImportError;
use super::rank;
use super::takeout::{HistoryEntry, Playlist, Subscription, SystemKind};
use crate::db::{Database, DbError};

/// Rows per transaction (`CHUNK_TX`); drizzle's 500-row statements fit in one.
const CHUNK_TX: usize = 200;
/// `IMPORT_LIMITS.historyEntries`: videos one user's history may hold.
pub const HISTORY_CAP: usize = 50_000;
const BASE_62: &str = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

impl From<DbError> for ImportError {
	fn from(error: DbError) -> Self {
		Self::internal(error)
	}
}

/// What one save did to the database: the longest a transaction held the write lock.
#[derive(Debug, Default, Clone, Copy)]
pub struct Holds {
	pub longest: Duration,
	pub transactions: usize,
}

/// The writer, used a transaction at a time, and the user's cancel.
pub struct Store<'a> {
	pub database: &'a Database,
	pub cancel: &'a AtomicBool,
	pub now_ms: i64,
	pub holds: Holds,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Counts {
	pub added: i64,
	pub existing: i64,
	/// Rows a cancel left unwritten.
	pub unsaved: i64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PlaylistCounts {
	pub playlists: i64,
	pub added: i64,
	pub existing: i64,
	/// Videos a cancel left unwritten.
	pub unsaved: i64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HistoryCounts {
	pub added: i64,
	pub existing: i64,
	pub capped: i64,
	/// Watch rows (as `existing` counts them) of the videos a cancel left unwritten.
	pub unsaved: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MergeMode {
	Latest,
	InsertOnly,
}

/// A count as JavaScript holds it: a concurrent write can push a difference below zero.
fn int(n: usize) -> i64 {
	i64::try_from(n).unwrap_or(i64::MAX)
}

/// `new Date(ms).getTime()`: `TimeClip`'s truncation toward zero.
#[expect(
	clippy::cast_possible_truncation,
	reason = "TimeClip: the value is within ±8.64e15"
)]
fn time_value(ms: f64) -> i64 {
	ms.trunc() as i64
}

impl Store<'_> {
	fn cancelled(&self) -> bool {
		self.cancel.load(Ordering::Relaxed)
	}

	/// One `BEGIN IMMEDIATE` transaction on the writer, timed.
	fn transaction<T>(
		&mut self,
		work: impl FnOnce(&Transaction<'_>) -> Result<T, ImportError>,
	) -> Result<T, ImportError> {
		let (value, held) = self
			.database
			.write_blocking(|connection: &mut Connection| {
				let started = Instant::now();
				let transaction = connection
					.transaction_with_behavior(TransactionBehavior::Immediate)
					.map_err(ImportError::from)?;
				let value = work(&transaction)?;
				transaction.commit().map_err(ImportError::from)?;
				Ok::<_, ImportError>((value, started.elapsed()))
			})?;

		self.holds.longest = self.holds.longest.max(held);
		self.holds.transactions += 1;
		// The TS yields to the event loop here; other writers take the lock in between.
		std::thread::yield_now();

		Ok(value)
	}

	fn video_count(&self, playlist_id: &str) -> Result<i64, ImportError> {
		let id = playlist_id.to_owned();
		let count: Option<i64> = self
			.database
			.read_blocking(move |connection: &Connection| {
				connection
					.query_row(
						"select \"videoCount\" from \"playlists\" where \"playlists\".\"id\" = ?",
						[&id],
						|row| row.get(0),
					)
					.optional()
					.map_err(ImportError::from)
			})?;

		Ok(count.unwrap_or(0))
	}

	/// `importSubscriptions`.
	pub fn subscriptions(
		&mut self,
		user_id: &str,
		subscriptions: &[Subscription],
	) -> Result<Counts, ImportError> {
		let mut added = 0;
		let mut reached = 0;
		let now = self.now_ms;

		for chunk in subscriptions.chunks(CHUNK_TX) {
			if self.cancelled() {
				break;
			}
			reached += chunk.len();

			added += self.transaction(|tx| {
				let mut added = 0_i64;
				for subscription in chunk {
					insert_channel(tx, &subscription.channel_id, &subscription.title, now)?;
				}
				let mut insert = tx.prepare_cached(
					"insert into \"subscriptions\" (\"userId\", \"channelId\", \"createdAt\") values (?, ?, ?) on conflict do nothing",
				)?;
				for subscription in chunk {
					added += int(insert.execute(params![user_id, subscription.channel_id, now])?);
				}
				Ok(added)
			})?;
		}

		Ok(Counts {
			added,
			existing: int(reached) - added,
			unsaved: int(subscriptions.len() - reached),
		})
	}

	/// `importHistory`: one entry per video at its latest watch, the newest kept under the cap, then
	/// the whole history re-ranked by watch time.
	pub fn history(
		&mut self,
		user_id: &str,
		entries: &[HistoryEntry],
		mode: MergeMode,
	) -> Result<HistoryCounts, ImportError> {
		let playlist_id = format!("{}{user_id}", SystemKind::History.prefix());
		let id = playlist_id.clone();
		let stored: HashSet<String> =
			self.database
				.read_blocking(move |connection: &Connection| {
					let mut statement = connection.prepare(
						"select \"videoId\" from \"playlist_videos\" where \"playlist_videos\".\"playlistId\" = ?",
					)?;
					let ids = statement
						.query_map([&id], |row| row.get::<_, String>(0))?
						.collect::<Result<HashSet<_>, _>>()?;
					Ok::<_, ImportError>(ids)
				})?;

		let selection = select_history_to_store(entries, &stored, HISTORY_CAP);
		let pending: Vec<&HistoryEntry> = match mode {
			MergeMode::InsertOnly => selection
				.keep
				.iter()
				.copied()
				.filter(|entry| !stored.contains(&entry.video_id))
				.collect(),
			MergeMode::Latest => selection.keep.clone(),
		};

		let saved = self.history_chunks(&playlist_id, &pending, mode);
		// Also after a failed or cancelled chunk, so what did get in is in its place.
		let reranked = self.database.write_blocking(|connection: &mut Connection| {
			rerank_by_added_at(connection, &playlist_id).map_err(ImportError::from)
		});
		let (added, reached) = saved?;
		reranked?;

		// The watch rows of the videos the save never reached.
		let unreached: HashSet<&str> = pending[reached..]
			.iter()
			.map(|entry| entry.video_id.as_str())
			.collect();
		let unsaved = if unreached.is_empty() {
			0
		} else {
			entries
				.iter()
				.filter(|entry| unreached.contains(entry.video_id.as_str()))
				.count()
		};

		Ok(HistoryCounts {
			added,
			existing: int(entries.len()) - added - int(selection.capped_rows) - int(unsaved),
			capped: int(selection.capped),
			unsaved: int(unsaved),
		})
	}

	/// The videos added, and how many of `pending` the save reached.
	fn history_chunks(
		&mut self,
		playlist_id: &str,
		pending: &[&HistoryEntry],
		mode: MergeMode,
	) -> Result<(i64, usize), ImportError> {
		let mut added = 0;
		let mut reached = 0;
		let now = self.now_ms;

		for chunk in pending.chunks(CHUNK_TX) {
			if self.cancelled() {
				break;
			}
			reached += chunk.len();

			let before = self.video_count(playlist_id)?;
			self.transaction(|tx| {
				for entry in chunk {
					if let Some(channel_id) = entry.channel_id.as_deref().filter(|id| !id.is_empty()) {
						let title = entry.channel_title.as_deref().unwrap_or(channel_id);
						insert_channel(tx, channel_id, title, now)?;
					}
				}
				for entry in chunk {
					insert_video(tx, &entry.video_id, entry.channel_id.as_deref(), entry.title.as_deref())?;
				}

				let ranks = ranks_at_top(tx, playlist_id, chunk.len())?;
				let sql = match mode {
					MergeMode::InsertOnly => {
						"insert into \"playlist_videos\" (\"playlistId\", \"videoId\", \"rank\", \"addedAt\", \"progress\") values (?, ?, ?, ?, null) on conflict do nothing"
					}
					MergeMode::Latest => {
						"insert into \"playlist_videos\" (\"playlistId\", \"videoId\", \"rank\", \"addedAt\", \"progress\") values (?, ?, ?, ?, null) on conflict (\"playlist_videos\".\"playlistId\", \"playlist_videos\".\"videoId\") do update set \"addedAt\" = max(\"playlist_videos\".\"addedAt\", excluded.addedAt)"
					}
				};
				let mut insert = tx.prepare_cached(sql)?;
				for (entry, rank) in chunk.iter().zip(&ranks) {
					insert.execute(params![
						playlist_id,
						entry.video_id,
						rank,
						time_value(entry.watched_at)
					])?;
				}
				Ok(())
			})?;
			added += self.video_count(playlist_id)? - before;
		}

		Ok((added, reached))
	}

	/// `importPlaylists`: Watch later and Liked videos into the built-in playlists, the others by
	/// title. New videos go to the top, the most recently added first.
	pub fn playlists(
		&mut self,
		user_id: &str,
		playlists: &[Playlist],
	) -> Result<PlaylistCounts, ImportError> {
		let mut total = PlaylistCounts::default();

		for playlist in playlists {
			if self.cancelled() {
				total.unsaved += int(playlist.videos.len());
				continue;
			}

			let playlist_id = match playlist.kind {
				Some(kind) => format!("{}{user_id}", kind.prefix()),
				None => self.user_playlist_id(user_id, &playlist.title)?,
			};

			let mut oldest_first: Vec<_> = playlist.videos.iter().collect();
			oldest_first.sort_by(|a, b| a.added_at.total_cmp(&b.added_at));

			let mut added = 0;
			let mut reached = 0;

			for chunk in oldest_first.chunks(CHUNK_TX) {
				if self.cancelled() {
					break;
				}
				reached += chunk.len();

				let before = self.video_count(&playlist_id)?;
				self.transaction(|tx| {
					for video in chunk {
						insert_video(tx, &video.video_id, None, None)?;
					}

					let mut ranks = ranks_at_top(tx, &playlist_id, chunk.len())?;
					ranks.reverse();
					let mut insert = tx.prepare_cached(
						"insert into \"playlist_videos\" (\"playlistId\", \"videoId\", \"rank\", \"addedAt\", \"progress\") values (?, ?, ?, ?, null) on conflict do nothing",
					)?;
					for (video, rank) in chunk.iter().zip(&ranks) {
						insert.execute(params![
							playlist_id,
							video.video_id,
							rank,
							time_value(video.added_at)
						])?;
					}
					Ok(())
				})?;
				added += self.video_count(&playlist_id)? - before;
			}

			total.playlists += 1;
			total.added += added;
			total.existing += int(reached) - added;
			total.unsaved += int(playlist.videos.len() - reached);
		}

		Ok(total)
	}

	/// `userPlaylistId`: the user's own playlist with this title, created if missing.
	fn user_playlist_id(&mut self, user_id: &str, title: &str) -> Result<String, ImportError> {
		let system = [
			SystemKind::WatchLater,
			SystemKind::Liked,
			SystemKind::History,
		]
		.iter()
		.any(|kind| kind.title() == title);
		let title = if system {
			format!("{title} (imported)")
		} else {
			title.to_owned()
		};
		let now = self.now_ms;
		let id = playlist_id();

		self.database.write_blocking(|connection: &mut Connection| {
			connection.execute(
				"insert into \"playlists\" (\"id\", \"userId\", \"kind\", \"title\", \"description\", \"privacy\", \"videoCount\", \"createdAt\", \"updatedAt\") values (?, ?, null, ?, ?, ?, ?, ?, ?) on conflict do nothing",
				params![id, user_id, title, "", "private", 0, now, now],
			)?;
			connection
				.query_row(
					"select \"id\" from \"playlists\" where ((\"playlists\".\"userId\" = ?) and (\"playlists\".\"title\" = ?))",
					params![user_id, title],
					|row| row.get(0),
				)
				.map_err(ImportError::from)
		})
	}
}

/// `nanoid`'s `customAlphabet(lowercase + numbers, 16)`.
fn playlist_id() -> String {
	const ALPHABET: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
	let mut id = String::with_capacity(16);

	while id.len() < 16 {
		let mut bytes = [0_u8; 32];
		let _ = getrandom::fill(&mut bytes);
		for byte in bytes {
			// 252 is the largest multiple of 36 under 256: no letter is likelier than another.
			if byte < 252 && id.len() < 16 {
				id.push(char::from(ALPHABET[usize::from(byte) % 36]));
			}
		}
	}

	id
}

/// `insertChannels`: a channel we haven't seen yet; a known one keeps its (fresher) metadata.
fn insert_channel(
	tx: &Transaction<'_>,
	id: &str,
	title: &str,
	now: i64,
) -> Result<(), ImportError> {
	tx.prepare_cached(
		"insert into \"channels\" (\"id\", \"title\", \"handle\", \"avatarUrl\", \"deleted\", \"hasStreams\", \"refreshedAt\", \"createdAt\") values (?, ?, null, null, ?, null, null, ?) on conflict do nothing",
	)?
	.execute(params![id, title, 0, now])?;
	Ok(())
}

/// `insertVideos`: a stub for the refresh job; a known video only gains what it was missing.
fn insert_video(
	tx: &Transaction<'_>,
	id: &str,
	channel_id: Option<&str>,
	title: Option<&str>,
) -> Result<(), ImportError> {
	tx.prepare_cached(
		"insert into \"videos\" (\"id\", \"channelId\", \"title\", \"duration\", \"views\", \"type\", \"publishedAt\", \"scheduledAt\", \"startedAt\", \"membersOnly\", \"unavailable\", \"updatedAt\") values (?, ?, ?, null, null, ?, null, null, null, ?, ?, null) on conflict (\"videos\".\"id\") do update set \"channelId\" = coalesce(\"videos\".\"channelId\", excluded.channelId), \"title\" = coalesce(\"videos\".\"title\", excluded.title)",
	)?
	.execute(params![id, channel_id, title, "video", 0, 0])?;
	Ok(())
}

/// `ranksAtTop`: `count` keys above every entry of the playlist, the new top first.
fn ranks_at_top(
	tx: &Transaction<'_>,
	playlist_id: &str,
	count: usize,
) -> Result<Vec<String>, ImportError> {
	let first: Option<String> = tx
		.prepare_cached(
			"select \"rank\" from \"playlist_videos\" where \"playlist_videos\".\"playlistId\" = ? order by \"playlist_videos\".\"rank\" asc limit ?",
		)?
		.query_row(params![playlist_id, 1], |row| row.get(0))
		.optional()?;

	rank::keys_above(first.as_deref(), count).map_err(ImportError::Internal)
}

/// `rerankByAddedAt`: the whole history re-ranked by watch time, newest first.
fn rerank_by_added_at(connection: &Connection, playlist_id: &str) -> rusqlite::Result<usize> {
	let digit = |divisor: u32| format!("substr('{BASE_62}', ordered.n / {divisor} % 62 + 1, 1)");
	let sql = format!(
		"UPDATE playlist_videos SET rank = 'd' || {} || {} || {} || {} FROM (SELECT videoId, ROW_NUMBER() OVER (ORDER BY addedAt DESC, videoId ASC) AS n FROM playlist_videos WHERE playlistId = ?1) AS ordered WHERE playlist_videos.playlistId = ?1 AND playlist_videos.videoId = ordered.videoId",
		digit(238_328),
		digit(3844),
		digit(62),
		digit(1),
	);

	connection.execute(&sql, [playlist_id])
}

/// `selectHistoryToStore`'s answer.
pub struct HistorySelection<'a> {
	pub keep: Vec<&'a HistoryEntry>,
	/// New videos left out because the history is full.
	pub capped: usize,
	/// Raw watch rows belonging to videos left out by the cap.
	pub capped_rows: usize,
}

/// `selectHistoryToStore`: videos already stored are always updated; of the new ones, the newest
/// fill the room left.
#[must_use]
pub fn select_history_to_store<'a>(
	entries: &'a [HistoryEntry],
	stored: &HashSet<String>,
	cap: usize,
) -> HistorySelection<'a> {
	let mut order: Vec<&str> = Vec::new();
	let mut latest: HashMap<&str, &HistoryEntry> = HashMap::new();

	for entry in entries {
		match latest.get(entry.video_id.as_str()) {
			None => {
				order.push(&entry.video_id);
				latest.insert(&entry.video_id, entry);
			}
			Some(seen) if entry.watched_at > seen.watched_at => {
				latest.insert(&entry.video_id, entry);
			}
			Some(_) => {}
		}
	}

	let (mut known, mut fresh) = (Vec::new(), Vec::new());

	for id in order {
		let entry = latest[id];
		if stored.contains(id) {
			known.push(entry);
		} else {
			fresh.push(entry);
		}
	}

	fresh.sort_by(|a, b| b.watched_at.total_cmp(&a.watched_at));
	let room = cap.saturating_sub(stored.len());
	let capped = fresh.len().saturating_sub(room);
	fresh.truncate(room);
	known.extend(fresh);

	let selected: HashSet<&str> = known.iter().map(|entry| entry.video_id.as_str()).collect();
	let capped_rows = entries
		.iter()
		.filter(|entry| !selected.contains(entry.video_id.as_str()))
		.count();

	HistorySelection {
		keep: known,
		capped,
		capped_rows,
	}
}

#[cfg(test)]
mod tests {
	use std::path::{Path, PathBuf};
	use std::sync::Arc;

	use super::*;
	use crate::api::areas::imports::takeout::PlaylistVideo;
	use crate::db::migrate;

	const USER: &str = "alice00000000001";

	fn ok<T, E: std::fmt::Debug>(result: Result<T, E>) -> T {
		result.unwrap_or_else(|e| panic!("{e:?}"))
	}

	/// A migrated database with one user and her built-in playlists, and a cancel the writer raises
	/// once `commits` transactions have committed on it.
	fn database(commits: usize) -> (PathBuf, Database, Arc<AtomicBool>) {
		let path =
			std::env::temp_dir().join(format!("sousvide-import-store-{}.db", super::super::uuid()));
		let mut connection = ok(Connection::open(&path));
		let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../packages/app/src/db/migrations");
		let migrations = ok(migrate::read_migrations(&dir));
		ok(migrate::run(&mut connection, &migrations, || 1));
		ok(connection.execute(
			"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES (?, 'alice', '', 1, 1)",
			[USER],
		));
		for kind in [
			SystemKind::WatchLater,
			SystemKind::Liked,
			SystemKind::History,
		] {
			ok(connection.execute(
				"INSERT INTO playlists (id, userId, kind, title, createdAt, updatedAt) VALUES (?, ?, ?, ?, 1, 1)",
				params![format!("{}{USER}", kind.prefix()), USER, format!("{kind:?}"), kind.title()],
			));
		}
		drop(connection);

		let database = Database::new(&path);
		let cancel = Arc::new(AtomicBool::new(false));
		let raise = Arc::clone(&cancel);
		let mut left = commits;
		ok(database.write_blocking(move |connection: &mut Connection| {
			connection.commit_hook(Some(move || {
				left = left.saturating_sub(1);
				if left == 0 {
					raise.store(true, Ordering::SeqCst);
				}
				false
			}))?;
			Ok::<_, ImportError>(())
		}));

		(path, database, cancel)
	}

	fn store<'a>(database: &'a Database, cancel: &'a AtomicBool) -> Store<'a> {
		Store {
			database,
			cancel,
			now_ms: 1_700_000_000_000,
			holds: Holds::default(),
		}
	}

	fn count(database: &Database, sql: &str) -> i64 {
		ok(database.read_blocking(|connection: &Connection| {
			connection
				.query_row(sql, [USER], |row| row.get(0))
				.map_err(ImportError::from)
		}))
	}

	/// The counts said `existing` for every row the cancel left unwritten (the TS's sums, over rows
	/// it would have written); now they hold the rows the save reached, and `unsaved` the rest.
	#[test]
	fn a_cancelled_subscriptions_save_counts_what_it_reached() {
		// The first commit saves five subscriptions beforehand, the second is the save's first.
		let (path, database, cancel) = database(2);
		let channel = |i: usize| format!("UC{i:022}");
		let subscriptions: Vec<Subscription> = (0..450)
			.map(|i| Subscription {
				channel_id: channel(i),
				title: format!("C{i}"),
			})
			.collect();
		ok(store(&database, &AtomicBool::new(false)).subscriptions(USER, &subscriptions[..5]));
		assert!(!cancel.load(Ordering::SeqCst));

		let counts = ok(store(&database, &cancel).subscriptions(USER, &subscriptions));
		assert_eq!(
			counts,
			Counts {
				added: 195,
				existing: 5,
				unsaved: 250,
			}
		);
		assert_eq!(
			count(
				&database,
				"SELECT count(*) FROM subscriptions WHERE userId = ?"
			),
			200
		);
		let _ = std::fs::remove_file(path);
	}

	#[test]
	fn a_cancelled_history_save_counts_what_it_reached_and_reranks_it() {
		let (path, database, cancel) = database(1);
		let entry = |i: usize, older: f64| HistoryEntry {
			video_id: format!("v{i:010}"),
			#[expect(clippy::cast_precision_loss, reason = "small test numbers")]
			watched_at: 1_600_000_000_000.0 + i as f64 * 1000.0 - older,
			title: None,
			channel_id: None,
			channel_title: None,
		};
		// 300 videos, the first 150 watched twice: the newest 200 are the first transaction.
		let mut entries: Vec<HistoryEntry> = (0..300).map(|i| entry(i, 0.0)).collect();
		entries.extend((0..150).map(|i| entry(i, 500.0)));

		let counts = ok(store(&database, &cancel).history(USER, &entries, MergeMode::Latest));
		assert_eq!(
			counts,
			HistoryCounts {
				added: 200,
				// The second watches of videos 100–149, which were saved.
				existing: 50,
				capped: 0,
				// Videos 0–99, two watches each.
				unsaved: 200,
			}
		);

		let ranked: Vec<String> = ok(database.read_blocking(|connection: &Connection| {
			let mut statement = connection.prepare(
				"SELECT videoId FROM playlist_videos WHERE playlistId = ? ORDER BY rank",
			)?;
			let ids = statement
				.query_map([format!("HL{USER}")], |row| row.get(0))?
				.collect::<Result<Vec<String>, _>>()?;
			Ok::<_, ImportError>(ids)
		}));
		let newest_first: Vec<String> = (100..300).rev().map(|i| format!("v{i:010}")).collect();
		assert_eq!(ranked, newest_first);
		let _ = std::fs::remove_file(path);
	}

	#[test]
	fn a_cancelled_playlists_save_counts_what_it_reached() {
		let (path, database, cancel) = database(1);
		let playlist = |title: &str, videos: usize| Playlist {
			title: title.to_owned(),
			kind: Some(SystemKind::WatchLater),
			videos: (0..videos)
				.map(|i| PlaylistVideo {
					video_id: format!("{title}{i:09}"),
					#[expect(clippy::cast_precision_loss, reason = "small test numbers")]
					added_at: i as f64,
				})
				.collect(),
		};

		let counts =
			ok(store(&database, &cancel).playlists(USER, &[playlist("a", 250), playlist("b", 10)]));
		assert_eq!(
			counts,
			PlaylistCounts {
				playlists: 1,
				added: 200,
				existing: 0,
				unsaved: 60,
			}
		);
		assert_eq!(
			count(
				&database,
				"SELECT count(*) FROM playlist_videos WHERE playlistId = 'WL' || ?"
			),
			200
		);
		let _ = std::fs::remove_file(path);
	}
}
