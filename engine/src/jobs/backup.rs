//! The nightly backup: `packages/app/src/server/jobs/backup.ts`, with the audit's fixes.
//!
//! # What a run does
//!
//! 1. **The directory.** `SOUSVIDE_BACKUP_DIR` (default: `backups/` beside the database). A missing
//!    one is created `0700`, its missing parents too (audit 27); an existing one keeps the
//!    permissions its operator gave it.
//! 2. **Leftovers.** The engine's staging files of an earlier run that never finished (a crash, a
//!    kill) are removed. So are the app job's (`sousvide-<timestamp>.db.partial`, main's 3675fa4)
//!    once the timestamp in their name is more than [`STALE_APP_STAGING`] old, as `backup.ts` does at
//!    the start of each run, so an instance moved from Bun's job to the engine's keeps nothing behind;
//!    a recent one may still be written by a Bun process that holds the old lease, and any other name
//!    (`manual-sousvide-….db.partial`) is the operator's.
//! 3. **The copy, with the online backup API** (`sqlite3_backup_*`), into a private file
//!    `.sousvide-<timestamp>.db.copy.partial` created `0600` before SQLite writes a byte (audit 27). The
//!    source is one of the engine's read-only connections, so it never creates a database that
//!    isn't there (audit 03), and it holds **one read transaction** for the whole copy: WAL lets
//!    Bun read and write meanwhile, and the copy is the snapshot at its start (without the
//!    transaction, a write from Bun would restart a stepwise backup). The pages go over in steps of
//!    [`PAGES_PER_STEP`]; between steps the copy checks for a shutdown and stops cleanly. This runs on
//!    a blocking thread, so Bun's event loop and the engine's async threads never wait on it: the
//!    TS job's `VACUUM INTO` ran on Bun's only thread and stalled every request for its duration
//!    (audit 22's spike). The copy is switched to `journal_mode = DELETE`, so it is one
//!    self-contained file.
//! 4. **Compaction.** The private copy is the database page for page, free pages included. It is
//!    `VACUUM INTO` the staging file `.sousvide-<timestamp>.db.partial` (also created `0600` first) and
//!    then deleted, so the published backup is as compact as the app's `VACUUM INTO` made it. Both
//!    files are private to this run: compaction reads nothing of the live database and holds none of
//!    its locks, and it runs on the same blocking thread. A shutdown interrupts it (a progress
//!    handler) and removes both files.
//! 5. **Verification, on the private staging copy opened read-write** (a read-only handle misses a
//!    violated `CHECK` constraint, audit 21): `PRAGMA integrity_check` must answer exactly `ok`,
//!    `PRAGMA foreign_key_check` must find nothing (the app refuses to start on a database that
//!    fails it, audit 04), and `__drizzle_migrations` must have rows (an empty database is no
//!    backup, audit 03).
//! 6. **Publish, then prune.** Only a verified copy is synced and renamed to its final name
//!    `sousvide-<timestamp>.db`. A copy that fails is deleted and the run fails, before retention
//!    looks at anything: a bad copy never takes a retention slot or displaces a good one (audit 02).
//!    Retention keeps the 7 newest backups and the 4 newest taken on a Sunday (UTC), and only
//!    considers names that are *exactly* `sousvide-YYYY-MM-DDTHH-MM-SS.db`: a prefixed or suffixed
//!    file (`manual-sousvide-….db`) is the operator's and is never deleted (audit 06).
//!
//! Every failure is returned to the runner (audit 05).

use std::fs;
use std::io;
use std::os::unix::fs::{DirBuilderExt as _, OpenOptionsExt as _, PermissionsExt as _};
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::backup::{Backup, StepResult};
use rusqlite::{Connection, OpenFlags};

use super::{JobError, Stopping};
use crate::db::{Database, DbError};

/// Pages copied per backup step (4 MiB with the default 4 KiB pages). Between steps the copy checks
/// for a shutdown.
pub const PAGES_PER_STEP: i32 = 1024;

/// SQLite instructions between two checks for a shutdown while the copy is compacted.
const PROGRESS_OPS: i32 = 10_000;

/// The startup floor of the first backup (`MINUTE` in `backup.ts`).
pub const FIRST_DELAY_FLOOR: Duration = Duration::from_secs(60);

/// Daily backups kept.
pub const KEEP_DAILY: usize = 7;

/// Sunday backups kept beyond those.
pub const KEEP_WEEKLY: usize = 4;

/// How old the app job's staging copy must be, by the timestamp in its name, before a run deletes it
/// as abandoned (`STALE_STAGING_MS` in `backup.ts`): `VACUUM INTO` blocks Bun's event loop, so a long
/// copy can outlast the job lease while its process still writes or checks it.
pub const STALE_APP_STAGING: Duration = Duration::from_hours(6);

const STAGING_PREFIX: &str = ".sousvide-";
const STAGING_SUFFIX: &str = ".partial";

/// What SQLite may leave beside a database file.
const SIDECARS: [&str; 4] = ["", "-journal", "-wal", "-shm"];

const DAY_MS: i64 = 86_400_000;

/// What a backup produced.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupOutcome {
	/// The new backup file.
	pub path: PathBuf,
	/// Its size in bytes.
	pub bytes: u64,
	/// Old backups retention removed.
	pub pruned: usize,
}

/// Days since 1970-01-01 of a civil date (Howard Hinnant's `days_from_civil`).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
	let year = if month <= 2 { year - 1 } else { year };
	let era = year.div_euclid(400);
	let year_of_era = year - era * 400;
	let day_of_year = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
	let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;

	era * 146_097 + day_of_era - 719_468
}

/// The civil date of a day count since 1970-01-01.
fn civil_from_days(days: i64) -> (i64, i64, i64) {
	let days = days + 719_468;
	let era = days.div_euclid(146_097);
	let day_of_era = days - era * 146_097;
	let year_of_era =
		(day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
	let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
	let shifted_month = (5 * day_of_year + 2) / 153;
	let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
	let month = if shifted_month < 10 {
		shifted_month + 3
	} else {
		shifted_month - 9
	};
	let year = year_of_era + era * 400 + i64::from(month <= 2);

	(year, month, day)
}

fn days_in_month(year: i64, month: i64) -> i64 {
	days_from_civil(
		if month == 12 { year + 1 } else { year },
		if month == 12 { 1 } else { month + 1 },
		1,
	) - days_from_civil(year, month, 1)
}

/// `sousvide-<timestamp>.db` for a time in Unix milliseconds, UTC, as `runBackup` names it
/// (`toISOString()` without milliseconds, colons as dashes).
#[must_use]
pub fn backup_filename(now_ms: u64) -> String {
	let ms = i64::try_from(now_ms).unwrap_or(i64::MAX);
	let (days, in_day) = (ms.div_euclid(DAY_MS), ms.rem_euclid(DAY_MS) / 1000);
	let (year, month, day) = civil_from_days(days);

	format!(
		"sousvide-{year:04}-{month:02}-{day:02}T{:02}-{:02}-{:02}.db",
		in_day / 3600,
		in_day / 60 % 60,
		in_day % 60
	)
}

/// `parseBackupDate`, strict: the Unix milliseconds of a name that is exactly
/// `sousvide-YYYY-MM-DDTHH-MM-SS.db` with a real date and time, else `None`. TS matched any name
/// *ending* in that pattern, so an operator's `manual-sousvide-….db` was rotated away (audit 06).
#[must_use]
pub fn parse_backup_date(filename: &str) -> Option<i64> {
	let stamp = filename.strip_prefix("sousvide-")?.strip_suffix(".db")?;
	let bytes = stamp.as_bytes();

	// YYYY-MM-DDTHH-MM-SS
	if bytes.len() != 19
		|| bytes[4] != b'-'
		|| bytes[7] != b'-'
		|| bytes[10] != b'T'
		|| bytes[13] != b'-'
		|| bytes[16] != b'-'
	{
		return None;
	}

	let number = |from: usize, to: usize| -> Option<i64> {
		let digits = &stamp[from..to];
		digits
			.bytes()
			.all(|byte| byte.is_ascii_digit())
			.then(|| digits.parse().ok())
			.flatten()
	};
	let (year, month, day) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
	let (hour, minute, second) = (number(11, 13)?, number(14, 16)?, number(17, 19)?);

	if !(1..=12).contains(&month)
		|| day < 1
		|| day > days_in_month(year, month)
		|| hour > 23
		|| minute > 59
		|| second > 59
	{
		return None;
	}

	Some(days_from_civil(year, month, day) * DAY_MS + (hour * 3600 + minute * 60 + second) * 1000)
}

/// Whether a Unix millisecond time falls on a Sunday, UTC (`getUTCDay() === 0`).
fn is_sunday(ms: i64) -> bool {
	// 1970-01-01 was a Thursday
	(ms.div_euclid(DAY_MS) + 4).rem_euclid(7) == 0
}

/// `selectRetention`: which backups to keep (the 7 newest, and the 4 newest taken on a Sunday) and
/// which to delete. Names [`parse_backup_date`] doesn't accept are in neither list.
#[must_use]
pub fn select_retention(filenames: &[String]) -> (Vec<String>, Vec<String>) {
	let mut dated: Vec<(&String, i64)> = filenames
		.iter()
		.filter_map(|name| Some((name, parse_backup_date(name)?)))
		.collect();
	// Newest first; equal dates keep their order, as `toSorted` does
	dated.sort_by_key(|(_, date)| std::cmp::Reverse(*date));

	let mut keep: Vec<&String> = dated
		.iter()
		.take(KEEP_DAILY)
		.map(|(name, _)| *name)
		.collect();

	for (name, _) in dated
		.iter()
		.filter(|(_, date)| is_sunday(*date))
		.take(KEEP_WEEKLY)
	{
		if !keep.contains(name) {
			keep.push(name);
		}
	}

	let remove = dated
		.iter()
		.filter(|(name, _)| !keep.contains(name))
		.map(|(name, _)| (*name).clone())
		.collect();

	(keep.into_iter().cloned().collect(), remove)
}

/// The names in `dir`, or none when it doesn't exist.
fn filenames(dir: &Path) -> io::Result<Vec<String>> {
	match fs::read_dir(dir) {
		Ok(entries) => Ok(entries
			.filter_map(|entry| entry.ok()?.file_name().into_string().ok())
			.collect()),
		Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
		Err(error) => Err(error),
	}
}

/// `backupFirstDelayMs`: the time until a daily backup is due (a day after the newest one), at least
/// a minute and at most `interval`; a minute when there is none.
///
/// # Errors
///
/// When the directory exists but can't be read.
pub fn first_delay(dir: &Path, interval: Duration, now_ms: u64) -> Result<Duration, JobError> {
	let names =
		filenames(dir).map_err(|error| JobError::io(format!("read {}", dir.display()), error))?;
	let newest = names
		.iter()
		.filter_map(|name| parse_backup_date(name))
		.max();

	let Some(newest) = newest else {
		return Ok(FIRST_DELAY_FLOOR);
	};

	let interval_ms = i64::try_from(interval.as_millis()).unwrap_or(i64::MAX);
	let floor_ms = i64::try_from(FIRST_DELAY_FLOOR.as_millis()).unwrap_or(0);
	let now = i64::try_from(now_ms).unwrap_or(i64::MAX);
	let due = newest.saturating_add(interval_ms).saturating_sub(now);

	Ok(Duration::from_millis(
		u64::try_from(due.max(floor_ms).min(interval_ms)).unwrap_or(0),
	))
}

/// Whether `name` is one of the engine's own staging files (`.sousvide-….partial`) or a file SQLite
/// left beside one.
fn is_staging(name: &str) -> bool {
	let base = SIDECARS.iter().find_map(|suffix| {
		name.strip_suffix(suffix)
			.filter(|base| base.ends_with(STAGING_SUFFIX))
	});

	base.is_some_and(|base| base.starts_with(STAGING_PREFIX))
}

/// Whether `name` is the app job's staging copy (`sousvide-<timestamp>.db.partial`, the timestamp
/// exactly as [`parse_backup_date`] accepts it) or a file SQLite left beside one, started more than
/// [`STALE_APP_STAGING`] before `now_ms`.
fn is_abandoned_app_staging(name: &str, now_ms: u64) -> bool {
	let started = SIDECARS.iter().find_map(|suffix| {
		parse_backup_date(name.strip_suffix(suffix)?.strip_suffix(STAGING_SUFFIX)?)
	});
	let stale = i64::try_from(STALE_APP_STAGING.as_millis()).unwrap_or(i64::MAX);
	let now = i64::try_from(now_ms).unwrap_or(i64::MAX);

	started.is_some_and(|started| now.saturating_sub(started) > stale)
}

/// Removes a file, ignoring one that is already gone.
fn remove(path: &Path) -> io::Result<()> {
	match fs::remove_file(path) {
		Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
		_ => Ok(()),
	}
}

/// Removes the staging file and anything SQLite left beside it.
fn discard(staging: &Path) {
	for suffix in SIDECARS {
		let mut path = staging.as_os_str().to_owned();
		path.push(suffix);
		let _ = remove(Path::new(&path));
	}
}

/// Creates the backup directory `0700` (and its missing parents), unless it exists.
fn ensure_dir(dir: &Path) -> Result<(), JobError> {
	if dir.is_dir() {
		return Ok(());
	}

	fs::DirBuilder::new()
		.recursive(true)
		.mode(0o700)
		.create(dir)
		.map_err(|error| JobError::io(format!("create {}", dir.display()), error))
}

/// What `PRAGMA integrity_check` and `foreign_key_check` found wrong with a copy, if anything.
fn verify(path: &Path) -> Result<Option<String>, rusqlite::Error> {
	// Read-write: a read-only handle doesn't report a violated CHECK constraint (audit 21)
	let copy = Connection::open_with_flags(
		path,
		OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
	)?;

	let integrity: Vec<String> = copy
		.prepare("PRAGMA integrity_check")?
		.query_map([], |row| row.get(0))?
		.collect::<Result<_, _>>()?;

	if integrity != ["ok"] {
		return Ok(Some(format!(
			"integrity_check failed: {}",
			integrity.join("; ")
		)));
	}

	let violations: Vec<(String, Option<i64>, String)> = copy
		.prepare("PRAGMA foreign_key_check")?
		.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
		.collect::<Result<_, _>>()?;

	if !violations.is_empty() {
		let listed: Vec<String> = violations
			.iter()
			.take(10)
			.map(|(table, rowid, parent)| {
				format!(
					"{table} row {} references a missing {parent}",
					rowid.map_or_else(|| "?".to_owned(), |rowid| rowid.to_string())
				)
			})
			.collect();

		return Ok(Some(format!(
			"foreign_key_check found {} violation(s): {}",
			violations.len(),
			listed.join("; ")
		)));
	}

	let migrations: rusqlite::Result<i64> =
		copy.query_row("SELECT count(*) FROM __drizzle_migrations", [], |row| {
			row.get(0)
		});

	match migrations {
		Ok(count) if count > 0 => Ok(None),
		_ => Ok(Some(
			"the copy has no applied migrations: it is not the app's database".to_owned(),
		)),
	}
}

/// Copies the database into `staging` through the online backup API, inside one read transaction on
/// a read-only connection.
fn copy(db: &Database, staging: &Path, stopping: &Stopping) -> Result<(), JobError> {
	let mut destination = Connection::open_with_flags(
		staging,
		OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
	)?;

	db.read_blocking(|source| {
		// The snapshot the copy reads: Bun's commits after this never restart it
		source.execute_batch("BEGIN")?;
		source.query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(()))?;

		let outcome = (|| {
			let backup = Backup::new(source, &mut destination)?;

			loop {
				if stopping.is_stopping() {
					return Err(JobError::Stopped);
				}

				match backup.step(PAGES_PER_STEP)? {
					StepResult::Done => return Ok(()),
					StepResult::Busy | StepResult::Locked => {
						std::thread::sleep(Duration::from_millis(10));
					}
					_ => {}
				}
			}
		})();

		// Ends the read transaction either way; the connection goes back to the pool only when it
		// ended cleanly
		source.execute_batch("COMMIT")?;
		outcome
	})?;

	// The source's header says WAL; a backup file should stand alone
	destination.pragma_update(None, "journal_mode", "DELETE")?;
	destination
		.close()
		.map_err(|(_, error)| JobError::from(error))?;
	Ok(())
}

/// `VACUUM INTO` from the private copy `raw` into `staging` (an empty file): the same database without
/// its free pages, rebuilt page by page as the app's `VACUUM INTO` writes it. Stops when the shutdown
/// starts.
fn compact(raw: &Path, staging: &Path, stopping: &Stopping) -> Result<(), JobError> {
	let target = staging.to_str().ok_or_else(|| {
		JobError::Failed(format!(
			"the backup path {} is not UTF-8",
			staging.display()
		))
	})?;
	let mut source = Connection::open_with_flags(
		raw,
		OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
	)?;
	let watching = stopping.clone();
	source.progress_handler(PROGRESS_OPS, Some(move || watching.is_stopping()))?;

	match source.execute("VACUUM INTO ?1", [target]) {
		Ok(_) => Ok(()),
		Err(_) if stopping.is_stopping() => Err(JobError::Stopped),
		Err(error) => Err(error.into()),
	}
}

/// Creates `path` empty and owner-only, before SQLite writes a page into it (audit 27).
fn create_private(path: &Path) -> Result<(), JobError> {
	fs::OpenOptions::new()
		.write(true)
		.create_new(true)
		.mode(0o600)
		.open(path)
		.map(drop)
		.map_err(|error| JobError::io(format!("create {}", path.display()), error))
}

/// Runs one backup into `dir`, named for `now_ms`. Blocking: call it from a blocking thread (the
/// `db-maintenance` job does, through `spawn_blocking`).
///
/// # Errors
///
/// When the directory can't be prepared, the copy fails or is stopped, or the copy fails
/// verification. Nothing is published or pruned then, and the staging files are gone.
pub fn run_blocking(
	db: &Database,
	dir: &Path,
	now_ms: u64,
	stopping: &Stopping,
) -> Result<BackupOutcome, JobError> {
	run_checked(db, dir, now_ms, stopping, &|_| Ok(()))
}

/// [`run_blocking`], with `before_verify` called on the staging copy between compaction and
/// verification (the tests damage it there, as `backup.verify.spec.ts` damages Bun's).
fn run_checked(
	db: &Database,
	dir: &Path,
	now_ms: u64,
	stopping: &Stopping,
	before_verify: &dyn Fn(&Path) -> Result<(), JobError>,
) -> Result<BackupOutcome, JobError> {
	ensure_dir(dir)?;

	for name in
		filenames(dir).map_err(|error| JobError::io(format!("read {}", dir.display()), error))?
	{
		if is_staging(&name) || is_abandoned_app_staging(&name, now_ms) {
			let _ = remove(&dir.join(&name));
		}
	}

	let name = backup_filename(now_ms);
	let raw = dir.join(format!(".{name}.copy{STAGING_SUFFIX}"));
	let staging = dir.join(format!(".{name}{STAGING_SUFFIX}"));
	let path = dir.join(&name);

	let checked = create_private(&raw)
		.and_then(|()| create_private(&staging))
		.and_then(|()| copy(db, &raw, stopping))
		.and_then(|()| compact(&raw, &staging, stopping))
		.and_then(|()| {
			discard(&raw);
			before_verify(&staging)
		})
		.and_then(|()| {
			verify(&staging)
				.map_err(JobError::from)
				.and_then(|problem| match problem {
					Some(problem) => {
						eprintln!("[backup] {problem} for {}", staging.display());
						Err(JobError::Failed(format!("backup rejected: {problem}")))
					}
					None => Ok(()),
				})
		});

	if let Err(error) = checked {
		discard(&raw);
		discard(&staging);
		return Err(error);
	}

	let published = (|| {
		let file = fs::File::open(&staging)?;
		file.set_permissions(fs::Permissions::from_mode(0o600))?;
		file.sync_all()?;
		let bytes = file.metadata()?.len();
		fs::rename(&staging, &path)?;
		// The rename itself survives a power cut once the directory is synced
		fs::File::open(dir)?.sync_all()?;
		Ok::<_, io::Error>(bytes)
	})();

	let bytes = match published {
		Ok(bytes) => bytes,
		Err(error) => {
			discard(&staging);
			return Err(JobError::io(format!("publish {}", path.display()), error));
		}
	};

	let names =
		filenames(dir).map_err(|error| JobError::io(format!("read {}", dir.display()), error))?;
	let (_, doomed) = select_retention(&names);
	let mut pruned = 0;

	for name in doomed {
		match remove(&dir.join(&name)) {
			Ok(()) => pruned += 1,
			Err(error) => eprintln!("[backup] failed to remove {name}: {error}"),
		}
	}

	Ok(BackupOutcome {
		path,
		bytes,
		pruned,
	})
}

/// [`run_blocking`] on tokio's blocking pool.
///
/// # Errors
///
/// As [`run_blocking`].
pub async fn run(
	db: &Database,
	dir: &Path,
	now_ms: u64,
	stopping: &Stopping,
) -> Result<BackupOutcome, JobError> {
	let (db, dir, stopping) = (db.clone(), dir.to_path_buf(), stopping.clone());

	tokio::task::spawn_blocking(move || run_blocking(&db, &dir, now_ms, &stopping))
		.await
		.map_err(|error| JobError::Db(DbError::Task(error.to_string())))?
}

#[cfg(test)]
mod tests;
