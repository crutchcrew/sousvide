//! The app's migrations, applied the way drizzle-orm 1.0.0-rc.6's `bun-sqlite` migrator applies them
//! (`readMigrationFiles` in `migrator.js`, `migrate` in `up-migrations/sqlite-program.js`), so a
//! database migrated by either side is up to date for the other, and one migrated part way by either
//! continues with the other.
//!
//! - **Folders.** `SOUSVIDE_MIGRATIONS_PATH` holds drizzle-kit's `<YYYYMMDDHHMMSS>_<name>/` folders;
//!   each with a `migration.sql` is a migration named after its folder. A `meta/_journal.json` (the
//!   layout before drizzle-kit 1.0) is refused with drizzle's own message.
//! - **Order.** By folder name. drizzle sorts with `localeCompare`; for drizzle-kit's names (a
//!   14-digit timestamp, `_`, lowercase words) that is the byte order used here.
//! - **Statements.** The file is read as UTF-8 (invalid bytes become U+FFFD, as Node's
//!   `Buffer.toString` does) and split on `--> statement-breakpoint`. Each piece runs as Bun's
//!   `db.query(piece).run()` runs it: its first statement only. A piece with no statement at all
//!   fails the migration, as it fails in Bun; statements after the first in one piece are skipped,
//!   as Bun skips them, with a warning.
//! - **`__drizzle_migrations`.** Created with drizzle's exact SQL (so `sqlite_master` matches), one
//!   row per migration: `hash` = SHA-256 hex of the file's text, `created_at` = the folder's
//!   timestamp as UTC milliseconds (`Date.UTC`), `name` = the folder, `applied_at` = the time as
//!   `Date.toISOString()` writes it. A migration whose name has a row is applied; its hash isn't
//!   compared, exactly as in drizzle.
//! - **One transaction.** Every pending migration and its row go in one transaction: all or none.
//!   It is `BEGIN IMMEDIATE` here (drizzle uses `BEGIN`), and the applied rows are read inside it, so
//!   another migrator can't interleave.
//! - **Foreign keys.** Off while migrating (rebuilding a table needs them off, and `PRAGMA
//!   foreign_keys` can't change inside a transaction), then `PRAGMA foreign_key_check` must find
//!   nothing, as `db/index.ts` insists, and they are turned on.
//! - **Older tables.** A `__drizzle_migrations` without the `name` column (drizzle before 1.0) is
//!   refused: drizzle upgrades it in place by matching timestamps and hashes, which the engine leaves
//!   to the app. Start the app once without the engine's `migrations` feature to upgrade it.

use std::collections::HashSet;
use std::fmt;
use std::io;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use rusqlite::fallible_iterator::FallibleIterator as _;
use sha2::{Digest as _, Sha256};

/// drizzle's default migrations table.
pub const MIGRATIONS_TABLE: &str = "__drizzle_migrations";

/// What drizzle-kit writes between statements.
pub const BREAKPOINT: &str = "--> statement-breakpoint";

/// The table as drizzle creates it, byte for byte (the template literal in `sqlite-program.js`,
/// tabs included): SQLite keeps this text in `sqlite_master`.
pub const CREATE_MIGRATIONS_TABLE: &str = "\n\t\t\t\tCREATE TABLE IF NOT EXISTS \"__drizzle_migrations\" (\n\t\t\t\t\tid INTEGER PRIMARY KEY,\n\t\t\t\t\thash text NOT NULL,\n\t\t\t\t\tcreated_at numeric,\n\t\t\t\t\tname text,\n\t\t\t\t\tapplied_at TEXT\n\t\t\t\t)\n\t\t\t";

const INSERT_MIGRATION: &str = "insert into \"__drizzle_migrations\" (\"hash\", \"created_at\", \"name\", \"applied_at\") values(?1, ?2, ?3, ?4)";

/// One migration folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Migration {
	/// The folder's name, which `__drizzle_migrations.name` records.
	pub name: String,
	/// `created_at`: the name's timestamp as UTC milliseconds.
	pub folder_millis: i64,
	/// `hash`: SHA-256 of [`sql`](Self::sql), lowercase hex.
	pub hash: String,
	/// The file's text.
	pub sql: String,
}

impl Migration {
	/// The pieces between `--> statement-breakpoint`s, as drizzle splits them.
	pub fn pieces(&self) -> impl Iterator<Item = &str> {
		self.sql.split(BREAKPOINT)
	}
}

/// What a run did.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct MigrationReport {
	/// The migrations applied now, in order.
	pub applied: Vec<String>,
	/// How many the database had already.
	pub already: usize,
}

/// Why migrating failed. Nothing was applied.
#[derive(Debug)]
pub enum MigrationError {
	/// The folder has drizzle-kit's old `meta/_journal.json`.
	OldJournal(PathBuf),
	/// A folder or file couldn't be read.
	Read { path: PathBuf, source: io::Error },
	/// A folder name doesn't start with a 14-digit timestamp.
	BadName(String),
	/// A piece of a migration has no statement (Bun's "Invalid SQL statement").
	EmptyStatement { migration: String, piece: usize },
	/// A statement failed.
	Statement {
		migration: String,
		piece: usize,
		source: rusqlite::Error,
	},
	/// `__drizzle_migrations` predates drizzle 1.0 (no `name` column).
	LegacyTable,
	/// `PRAGMA foreign_key_check` found rows; the first ten, as JSON.
	ForeignKeys(String),
	/// Reading or recording the applied migrations failed.
	Sqlite(rusqlite::Error),
}

impl MigrationError {
	/// The SQLite error behind this one, if any.
	#[must_use]
	pub fn sqlite_error(&self) -> Option<&rusqlite::Error> {
		match self {
			Self::Statement { source, .. } | Self::Sqlite(source) => Some(source),
			_ => None,
		}
	}
}

impl fmt::Display for MigrationError {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		match self {
			Self::OldJournal(_) => f.write_str(
				"We detected that you have old drizzle-kit migration folders. You must upgrade drizzle-kit and run \"drizzle-kit up\"",
			),
			Self::Read { path, source } => write!(f, "cannot read {}: {source}", path.display()),
			Self::BadName(name) => write!(
				f,
				"migration folder {name:?} doesn't start with a YYYYMMDDHHMMSS timestamp"
			),
			Self::EmptyStatement { migration, piece } => write!(
				f,
				"migration {migration}: statement {} is empty (Invalid SQL statement)",
				piece + 1
			),
			Self::Statement {
				migration,
				piece,
				source,
			} => write!(f, "migration {migration}: statement {} failed: {source}", piece + 1),
			Self::LegacyTable => write!(
				f,
				"{MIGRATIONS_TABLE} has no name column (drizzle-orm before 1.0): start the app once without the engine's migrations feature (SOUSVIDE_ENGINE_FEATURES) so drizzle upgrades it"
			),
			Self::ForeignKeys(rows) => write!(f, "Foreign key violations after migrating: {rows}"),
			Self::Sqlite(error) => write!(f, "{error}"),
		}
	}
}

impl std::error::Error for MigrationError {
	fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
		match self {
			Self::Read { source, .. } => Some(source),
			Self::Statement { source, .. } | Self::Sqlite(source) => Some(source),
			_ => None,
		}
	}
}

impl From<rusqlite::Error> for MigrationError {
	fn from(error: rusqlite::Error) -> Self {
		Self::Sqlite(error)
	}
}

/// Days from 1970-01-01 to `year-month-day` in the proleptic Gregorian calendar (Hinnant's
/// `days_from_civil`).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
	let year = if month <= 2 { year - 1 } else { year };
	let era = year.div_euclid(400);
	let year_of_era = year - era * 400;
	let month_index = (month + 9) % 12;
	let day_of_year = (153 * month_index + 2) / 5 + day - 1;
	let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;

	era * 146_097 + day_of_era - 719_468
}

/// `(year, month, day)` of a day count since 1970-01-01 (Hinnant's `civil_from_days`).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
	let days = days + 719_468;
	let era = days.div_euclid(146_097);
	let day_of_era = days - era * 146_097;
	let year_of_era =
		(day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
	let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
	let month_index = (5 * day_of_year + 2) / 153;
	let day = day_of_year - (153 * month_index + 2) / 5 + 1;
	let month = if month_index < 10 {
		month_index + 3
	} else {
		month_index - 9
	};
	let year = year_of_era + era * 400 + i64::from(month <= 2);

	(year, month, day)
}

/// `formatToMillis`: `Date.UTC` of the name's `YYYYMMDDHHMMSS`, out-of-range fields rolling over as
/// `Date.UTC` rolls them (month 13 is January of the next year), and years 0–99 meaning 1900–1999.
#[must_use]
pub fn format_to_millis(name: &str) -> Option<i64> {
	let stamp = name.get(..14)?;

	if !stamp.bytes().all(|byte| byte.is_ascii_digit()) {
		return None;
	}

	let field = |from: usize, to: usize| stamp[from..to].parse::<i64>().ok();
	let mut year = field(0, 4)?;

	if (0..=99).contains(&year) {
		year += 1900;
	}

	let months = year * 12 + field(4, 6)? - 1;
	let days =
		days_from_civil(months.div_euclid(12), months.rem_euclid(12) + 1, 1) + field(6, 8)? - 1;
	let seconds = ((days * 24 + field(8, 10)?) * 60 + field(10, 12)?) * 60 + field(12, 14)?;

	Some(seconds * 1000)
}

/// `new Date(ms).toISOString()`: `YYYY-MM-DDTHH:MM:SS.mmmZ`.
#[must_use]
pub fn iso_string(unix_ms: u64) -> String {
	let ms = i64::try_from(unix_ms).unwrap_or(i64::MAX);
	let (days, in_day) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
	let (year, month, day) = civil_from_days(days);

	format!(
		"{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
		in_day / 3_600_000,
		in_day / 60_000 % 60,
		in_day / 1000 % 60,
		in_day % 1000
	)
}

/// `readMigrationFiles`: the migrations in `dir`, in the order drizzle applies them.
///
/// # Errors
///
/// When `dir` can't be listed, a `migration.sql` can't be read, the layout is drizzle-kit's old one,
/// or a folder name has no timestamp.
pub fn read_migrations(dir: &Path) -> Result<Vec<Migration>, MigrationError> {
	if dir.join("meta").join("_journal.json").exists() {
		return Err(MigrationError::OldJournal(dir.to_path_buf()));
	}

	let read_error = |path: &Path| {
		let path = path.to_path_buf();
		move |source| MigrationError::Read { path, source }
	};
	let mut found = Vec::new();

	for entry in std::fs::read_dir(dir).map_err(read_error(dir))? {
		let entry = entry.map_err(read_error(dir))?;
		// A name that isn't UTF-8 can't be a drizzle-kit folder (Node would mangle it and miss the file)
		let Ok(name) = entry.file_name().into_string() else {
			continue;
		};
		let path = dir.join(&name).join("migration.sql");

		// `existsSync`, which follows symlinks
		if path.exists() {
			found.push((name, path));
		}
	}

	found.sort_by(|a, b| a.0.cmp(&b.0));

	found
		.into_iter()
		.map(|(name, path)| {
			let bytes = std::fs::read(&path).map_err(read_error(&path))?;
			let sql = String::from_utf8_lossy(&bytes).into_owned();
			let folder_millis =
				format_to_millis(&name).ok_or_else(|| MigrationError::BadName(name.clone()))?;
			let hash = Sha256::digest(sql.as_bytes()).iter().fold(
				String::with_capacity(64),
				|mut hex, byte| {
					hex.push(char::from(b"0123456789abcdef"[usize::from(byte >> 4)]));
					hex.push(char::from(b"0123456789abcdef"[usize::from(byte & 0x0f)]));
					hex
				},
			);

			Ok(Migration {
				name,
				folder_millis,
				hash,
				sql,
			})
		})
		.collect()
}

/// Runs one piece as Bun's `db.query(piece).run()` does: its first statement, to the end.
fn run_piece(
	connection: &Connection,
	migration: &str,
	index: usize,
	piece: &str,
) -> Result<(), MigrationError> {
	let failed = |source| MigrationError::Statement {
		migration: migration.to_owned(),
		piece: index,
		source,
	};
	let mut batch = rusqlite::Batch::new(connection, piece);
	let Some(mut statement) = batch.next().map_err(failed)? else {
		return Err(MigrationError::EmptyStatement {
			migration: migration.to_owned(),
			piece: index,
		});
	};
	let mut rows = statement.raw_query();

	while rows.next().map_err(failed)?.is_some() {}

	drop(rows);
	drop(statement);

	// Bun prepares only the first statement of the text and ignores the rest; so does the engine,
	// or the two would build different schemas from the same file. Preparing the rest only to warn
	// (an unprepareable tail is ignored by Bun as well).
	if matches!(batch.next(), Ok(Some(_))) {
		eprintln!(
			"[db] migration {migration}: statement {} holds more than one statement; only the first runs, as in the app",
			index + 1
		);
	}

	Ok(())
}

fn applied_names(connection: &Connection) -> Result<HashSet<String>, MigrationError> {
	let mut statement = connection.prepare(&format!("SELECT name FROM \"{MIGRATIONS_TABLE}\""))?;
	let names = statement
		.query_map([], |row| row.get::<_, Option<String>>(0))?
		.collect::<Result<Vec<_>, _>>()?;

	Ok(names.into_iter().flatten().collect())
}

fn foreign_key_violations(
	connection: &Connection,
) -> Result<Vec<serde_json::Value>, MigrationError> {
	let mut statement = connection.prepare("PRAGMA foreign_key_check")?;
	let rows = statement
		.query_map([], |row| {
			Ok(serde_json::json!({
				"table": row.get::<_, Option<String>>(0)?,
				"rowid": row.get::<_, Option<i64>>(1)?,
				"parent": row.get::<_, Option<String>>(2)?,
				"fkid": row.get::<_, Option<i64>>(3)?,
			}))
		})?
		.collect::<Result<Vec<_>, _>>()?;

	Ok(rows)
}

/// Applies the `migrations` the database lacks, in one transaction, then checks foreign keys and
/// turns them on. `now_ms` is the clock `applied_at` is read from, once per migration (drizzle takes
/// `new Date()` for each row).
///
/// # Errors
///
/// See [`MigrationError`]. On any error the transaction is rolled back.
pub fn run(
	connection: &mut Connection,
	migrations: &[Migration],
	now_ms: impl Fn() -> u64,
) -> Result<MigrationReport, MigrationError> {
	connection.pragma_update(None, "foreign_keys", false)?;

	let exists = connection
		.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1")?
		.exists([MIGRATIONS_TABLE])?;

	if exists {
		let has_name = connection
			.prepare("SELECT 1 FROM pragma_table_info(?1) WHERE name = 'name'")?
			.exists([MIGRATIONS_TABLE])?;

		if !has_name {
			return Err(MigrationError::LegacyTable);
		}
	} else {
		// Outside the transaction, as drizzle creates it
		connection.execute_batch(CREATE_MIGRATIONS_TABLE)?;
	}

	let transaction =
		connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
	let applied = applied_names(&transaction)?;
	let mut report = MigrationReport {
		applied: Vec::new(),
		already: migrations
			.iter()
			.filter(|migration| applied.contains(&migration.name))
			.count(),
	};

	for migration in migrations
		.iter()
		.filter(|migration| !applied.contains(&migration.name))
	{
		for (index, piece) in migration.pieces().enumerate() {
			run_piece(&transaction, &migration.name, index, piece)?;
		}

		transaction.execute(
			INSERT_MIGRATION,
			rusqlite::params![
				migration.hash,
				migration.folder_millis,
				migration.name,
				iso_string(now_ms())
			],
		)?;
		report.applied.push(migration.name.clone());
	}

	transaction.commit()?;

	let violations = foreign_key_violations(connection)?;

	if !violations.is_empty() {
		let first: Vec<_> = violations.into_iter().take(10).collect();
		return Err(MigrationError::ForeignKeys(
			serde_json::Value::Array(first).to_string(),
		));
	}

	connection.pragma_update(None, "foreign_keys", true)?;
	Ok(report)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn timestamps_are_utc_milliseconds_like_date_utc() {
		// Date.UTC(2026, 9, 4, 12, 18, 30)
		assert_eq!(
			format_to_millis("20261004121830_init"),
			Some(1_791_116_310_000)
		);
		assert_eq!(format_to_millis("19700101000000_x"), Some(0));
		// Month 13 rolls over into the next year, day 0 is the last day of the month before
		assert_eq!(
			format_to_millis("20261301000000"),
			format_to_millis("20270101000000")
		);
		assert_eq!(
			format_to_millis("20260300000000"),
			format_to_millis("20260228000000")
		);
		// Two-digit years are 19xx
		assert_eq!(
			format_to_millis("00990101000000"),
			format_to_millis("19990101000000")
		);
		assert_eq!(format_to_millis("2026_init"), None);
		assert_eq!(format_to_millis("2026100412183x"), None);
	}

	#[test]
	fn iso_strings_match_to_iso_string() {
		assert_eq!(iso_string(0), "1970-01-01T00:00:00.000Z");
		// new Date(1791116310123).toISOString()
		assert_eq!(iso_string(1_791_116_310_123), "2026-10-04T12:18:30.123Z");
		assert_eq!(iso_string(951_782_400_000), "2000-02-29T00:00:00.000Z");
	}

	#[test]
	fn civil_round_trips() {
		for days in [-800_000_i64, -1, 0, 1, 59, 60, 11_016, 20_000, 2_932_896] {
			let (year, month, day) = civil_from_days(days);
			assert_eq!(days_from_civil(year, month, day), days);
		}
	}
}
