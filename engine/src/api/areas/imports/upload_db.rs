//! An uploaded SQLite database (the `NewPipe` export), read without trusting it. Bun opens the
//! file read-only and collects whatever its queries return (`formats/newpipe.ts`); here the read is
//! bounded too, a deliberate hardening (README, "The imports"):
//!
//! - the file is opened `immutable` and `query_only`, with no attached databases, the defensive
//!   flag on and the schema untrusted (no function with side effects in a default or a generated
//!   column);
//! - every table the queries read must be a real table: a view (`WITH RECURSIVE` makes rows
//!   without end out of a few bytes), a virtual table or a table with a generated column (one
//!   instruction that can take any time, on every row) is refused;
//! - SQLite stops after an instruction budget, and once the import is cancelled;
//! - a value or row past [`MAX_VALUE`] bytes, or more rows or text over all the queries than
//!   [`Limits::DEFAULT`], fail the read.
//!
//! Every refusal is the error Bun gives a database it can't read.

use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::config::DbConfig;
use rusqlite::limits::Limit;
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};

use super::formats::Cell;

/// `SQLITE_LIMIT_LENGTH`: the largest string, blob or row SQLite reads or makes. A `NewPipe` row is
/// a few hundred bytes.
const MAX_VALUE: i32 = 1024 * 1024;
/// SQLite virtual-machine instructions between two calls of the progress handler.
const OPS_PER_CHECK: i32 = 10_000;

/// What the queries of one read may cost together.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
	/// Calls of the progress handler, each [`OPS_PER_CHECK`] instructions.
	pub checks: u32,
	pub rows: usize,
	/// Bytes of text cells.
	pub text: usize,
}

impl Limits {
	/// 5·10⁸ instructions (reading a 30 MB database of 920,000 rows takes 7.3·10⁶), 1,000,000 rows
	/// (far past any watch history: Bun keeps 50,000 videos) and 256 MiB of text.
	pub const DEFAULT: Self = Self {
		checks: 50_000,
		rows: 1_000_000,
		text: 256 * 1024 * 1024,
	};
}

/// Why the read stopped.
#[derive(Debug)]
pub enum Failure {
	/// The database can't be read, or is past a limit.
	Invalid(String),
	/// The import was cancelled.
	Cancelled,
}

/// A query's rows: the column names, then the cells of each row in their order.
pub struct Table {
	pub names: Vec<String>,
	pub rows: Vec<Vec<Cell>>,
}

/// The open database and what its queries may still return.
pub struct UploadedDatabase {
	connection: Connection,
	cancel: Arc<AtomicBool>,
	left: Limits,
}

fn invalid(error: impl std::fmt::Display) -> Failure {
	Failure::Invalid(error.to_string())
}

impl UploadedDatabase {
	/// Opens the database at `path` (a private copy of `header`'s file) for reading `tables`.
	pub fn open(
		path: &Path,
		header: &[u8],
		tables: &[&str],
		cancel: &Arc<AtomicBool>,
		limits: Limits,
	) -> Result<Self, Failure> {
		// Bun's read-only open can't read a WAL database without its `-shm` and `-wal` files (it
		// can't make them), which `immutable` would read: refused alike.
		if header.get(19) == Some(&2) {
			return Err(invalid("a WAL database"));
		}

		let url = url::Url::from_file_path(path).map_err(|()| invalid("a relative path"))?;
		let mut connection = Connection::open_with_flags(
			format!("{url}?immutable=1"),
			OpenFlags::SQLITE_OPEN_READ_ONLY
				| OpenFlags::SQLITE_OPEN_NO_MUTEX
				| OpenFlags::SQLITE_OPEN_URI,
		)
		.map_err(invalid)?;

		connection
			.set_limit(Limit::SQLITE_LIMIT_LENGTH, MAX_VALUE)
			.map_err(invalid)?;
		connection
			.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0)
			.map_err(invalid)?;
		connection
			.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)
			.map_err(invalid)?;
		connection
			.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)
			.map_err(invalid)?;
		connection
			.execute_batch("PRAGMA query_only = ON")
			.map_err(invalid)?;

		let flag = Arc::clone(cancel);
		let mut checks = 0_u32;
		connection
			.progress_handler(
				OPS_PER_CHECK,
				Some(move || {
					checks += 1;
					checks > limits.checks || flag.load(Ordering::Relaxed)
				}),
			)
			.map_err(invalid)?;

		let database = Self {
			connection,
			cancel: Arc::clone(cancel),
			left: limits,
		};

		for table in tables {
			database.require_table(table)?;
		}

		Ok(database)
	}

	fn failure(&self, error: impl std::fmt::Display) -> Failure {
		if self.cancel.load(Ordering::Relaxed) {
			Failure::Cancelled
		} else {
			invalid(error)
		}
	}

	/// `name` (as SQLite matches it, ignoring case) is a real table, without generated columns.
	fn require_table(&self, name: &str) -> Result<(), Failure> {
		let mut statement = self
			.connection
			.prepare("SELECT type, sql FROM sqlite_master WHERE name = ?1 COLLATE NOCASE")
			.map_err(|error| self.failure(error))?;
		let found = statement
			.query_map([name], |row| {
				Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
			})
			.and_then(Iterator::collect::<Result<Vec<_>, _>>)
			.map_err(|error| self.failure(error))?;

		let table = match found.as_slice() {
			[(kind, Some(sql))] if kind == "table" => sql
				.trim_start()
				.get(..12)
				.is_some_and(|start| start.eq_ignore_ascii_case("create table")),
			_ => false,
		};

		if !table {
			return Err(invalid(format!("`{name}` is not a table")));
		}

		let generated: i64 = self
			.connection
			.query_row(
				"SELECT count(*) FROM pragma_table_xinfo(?1) WHERE hidden IN (2, 3)",
				[name],
				|row| row.get(0),
			)
			.map_err(|error| self.failure(error))?;

		if generated == 0 {
			Ok(())
		} else {
			Err(invalid(format!("`{name}` has generated columns")))
		}
	}

	/// The rows of `sql`, counted against the limits.
	pub fn query(&mut self, sql: &str) -> Result<Table, Failure> {
		let mut statement = self
			.connection
			.prepare(sql)
			.map_err(|error| self.failure(error))?;
		let names: Vec<String> = statement.column_names().map(str::to_owned).collect();
		let mut rows = statement.query([]).map_err(|error| self.failure(error))?;
		let mut out = Vec::new();

		loop {
			let row = match rows.next() {
				Ok(Some(row)) => row,
				Ok(None) => break,
				Err(error) => return Err(self.failure(error)),
			};

			if self.left.rows == 0 {
				return Err(invalid("past the row limit"));
			}
			self.left.rows -= 1;

			let mut cells = Vec::with_capacity(names.len());
			for index in 0..names.len() {
				let value = row.get_ref(index).map_err(|error| self.failure(error))?;
				if let ValueRef::Text(text) = value {
					self.left.text = self
						.left
						.text
						.checked_sub(text.len())
						.ok_or_else(|| invalid("past the text limit"))?;
				}
				cells.push(cell(value));
			}
			out.push(cells);
		}

		Ok(Table { names, rows: out })
	}
}

/// A cell as `bun:sqlite` hands it over.
fn cell(value: ValueRef<'_>) -> Cell {
	match value {
		ValueRef::Null => Cell::Null,
		#[expect(
			clippy::cast_precision_loss,
			reason = "bun:sqlite reads an INTEGER as a JavaScript number, rounding past 2^53 alike"
		)]
		ValueRef::Integer(n) => Cell::Number(n as f64),
		ValueRef::Real(n) => Cell::Number(n),
		ValueRef::Text(text) => Cell::Text(String::from_utf8_lossy(text).into_owned()),
		ValueRef::Blob(_) => Cell::Blob,
	}
}
