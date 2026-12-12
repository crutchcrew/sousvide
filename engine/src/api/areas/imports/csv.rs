//! `features/import/server/csv.ts`: the Takeout CSVs. The `csv` crate is not used: its quoting
//! rules differ from this minimal parser's (a quote opens a quoted run anywhere in a cell, `""` inside
//! one is a quote, blank lines are dropped), and every cell must come out as the TS reads it.

use super::error::ImportError;
use crate::js;

/// Real Takeout files have a handful of columns; wider headers only multiply the work per row.
const MAX_COLUMNS: usize = 64;

/// `parseCsv`: rows of cells, a leading BOM and blank lines dropped.
#[must_use]
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
	let content = text.strip_prefix('\u{feff}').unwrap_or(text);
	let mut rows = Vec::new();
	let mut row: Vec<String> = Vec::new();
	let mut cell = String::new();
	let mut quoted = false;
	let mut chars = content.chars().peekable();

	while let Some(c) = chars.next() {
		if quoted {
			if c != '"' {
				cell.push(c);
			} else if chars.peek() == Some(&'"') {
				cell.push('"');
				chars.next();
			} else {
				quoted = false;
			}
		} else if c == '"' {
			quoted = true;
		} else if c == ',' {
			row.push(std::mem::take(&mut cell));
		} else if c == '\n' || c == '\r' {
			if c == '\r' && chars.peek() == Some(&'\n') {
				chars.next();
			}
			row.push(std::mem::take(&mut cell));
			if row.len() > 1 || !row[0].is_empty() {
				rows.push(std::mem::take(&mut row));
			} else {
				row.clear();
			}
		} else {
			cell.push(c);
		}
	}

	if !cell.is_empty() || !row.is_empty() {
		row.push(cell);
		rows.push(row);
	}

	rows
}

/// `parseCsvTable`: the lower-cased, trimmed header names and the rows under them. A record is
/// read by name with [`CsvTable::cell`], as the TS reads its `Record<string, string>`.
pub struct CsvTable {
	pub columns: Vec<String>,
	rows: Vec<Vec<String>>,
}

impl CsvTable {
	pub fn parse(text: &str) -> Result<Self, ImportError> {
		let mut rows = parse_csv(text);
		let names = if rows.is_empty() {
			Vec::new()
		} else {
			rows.remove(0)
		};

		if names.len() > MAX_COLUMNS {
			return Err(ImportError::format(format!(
				"Too many columns: expected at most {MAX_COLUMNS}"
			)));
		}

		Ok(Self {
			columns: names
				.iter()
				.map(|name| js::trim(name).to_lowercase())
				.collect(),
			rows,
		})
	}

	/// How many records there are.
	#[must_use]
	pub fn len(&self) -> usize {
		self.rows.len()
	}

	/// `record[column]` of record `index`: the trimmed cell (`''` past the row's end), or `None`
	/// for a column the header lacks. A name the header repeats reads its last column, as
	/// `Object.fromEntries` keeps the last.
	#[must_use]
	pub fn cell(&self, index: usize, column: &str) -> Option<&str> {
		let position = self.columns.iter().rposition(|name| name == column)?;

		Some(
			self.rows[index]
				.get(position)
				.map_or("", |cell| js::trim(cell)),
		)
	}

	/// `columnsOf`: the English header when the file has it, else the file's own header once its
	/// first record reads as that kind of file.
	#[must_use]
	pub fn columns_of(&self, english: &[&str], is_row: fn(&[&str]) -> bool) -> Option<Vec<String>> {
		if self.columns.iter().any(|column| column == english[0]) {
			return Some(english.iter().map(|&name| name.to_owned()).collect());
		}

		if self.rows.is_empty() {
			return None;
		}

		let first: Vec<&str> = self
			.columns
			.iter()
			.map(|column| self.cell(0, column).unwrap_or(""))
			.collect();

		is_row(&first).then(|| self.columns.clone())
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn parses_like_the_ts() {
		assert_eq!(
			parse_csv("\u{feff}a,\"b\"\"c\",d\r\n\r\n\"x\ny\",z\rlast"),
			vec![vec!["a", "b\"c", "d"], vec!["x\ny", "z"], vec!["last"]]
		);
		assert_eq!(parse_csv("a,\n,\n"), vec![vec!["a", ""], vec!["", ""]]);
		assert_eq!(parse_csv("a\"b\"c"), vec![vec!["abc"]]);
		assert_eq!(parse_csv("").len(), 0);
		let table = CsvTable::parse(" Id ,id\nx , y\nz").unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(table.cell(0, "id"), Some("y"));
		assert_eq!(table.cell(1, "id"), Some(""));
		assert_eq!(table.cell(1, "other"), None);
	}
}
