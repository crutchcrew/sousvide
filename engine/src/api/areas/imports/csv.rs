//! `features/import/server/csv.ts`: the Takeout CSVs. The `csv` crate is not used: its quoting
//! rules differ from this minimal parser's (a quote opens a quoted run anywhere in a cell, `""` inside
//! one is a quote, blank lines are dropped), and every cell must come out as the TS reads it.

use super::error::ImportError;
use crate::js;

/// Real Takeout files have a handful of columns; wider headers only multiply the work per row.
const MAX_COLUMNS: usize = 64;

/// `parseCsvTable` (over `parseCsv`) in one pass that keeps only what a record is read for: the
/// cells under the header, trimmed as they are read, without the empty ones at a row's end
/// (`row[i] ?? ''` reads those alike). A header past [`MAX_COLUMNS`] fails as soon as its 65th cell
/// ends, and a row's cells past the header's width are never stored: a row of commas costs nothing,
/// where the TS (and this port before) built every cell first. Records are read by name with
/// [`CsvTable::cell`], as the TS reads its `Record<string, string>`.
pub struct CsvTable {
	/// The lower-cased, trimmed header names.
	pub columns: Vec<String>,
	/// The kept cells' text, one after the other.
	text: String,
	/// Where each kept cell ends in `text` (it starts where the one before ends).
	ends: Vec<u32>,
	/// Each record's first kept cell, an index into `ends`.
	starts: Vec<u32>,
}

/// An offset into the table: a CSV under 4 GiB (they are at most 5 MiB) keeps it in a `u32`.
fn offset(at: usize) -> Result<u32, ImportError> {
	u32::try_from(at).map_err(|_| ImportError::internal("a CSV past 4 GiB"))
}

/// `parseCsv`'s state as it reads: the row and the cell being read.
struct Reader {
	table: CsvTable,
	/// The header's cells, untrimmed, until its row ends; `None` once it has.
	header: Option<Vec<String>>,
	/// The cell being read, while it is stored.
	cell: String,
	/// Cells of this row ended so far, those past the header's width included.
	cells: usize,
	/// The row's first cell, untrimmed, was `''`.
	first_empty: bool,
	/// The cell being read has a character, stored or not.
	any: bool,
	/// The first of this row's kept cells (an index into `ends`).
	row_start: usize,
}

impl Reader {
	/// Whether the cell being read is stored: one of the header's first 65, or under its width.
	fn keeps(&self) -> bool {
		match &self.header {
			Some(_) => self.cells <= MAX_COLUMNS,
			None => self.cells < self.table.columns.len(),
		}
	}

	fn push(&mut self, c: char) {
		self.any = true;
		if self.keeps() {
			self.cell.push(c);
		}
	}

	/// `row.push(cell); cell = ''`.
	fn end_cell(&mut self) -> Result<(), ImportError> {
		if self.cells == 0 {
			self.first_empty = !self.any;
		}

		if self.keeps() {
			if let Some(header) = &mut self.header {
				header.push(std::mem::take(&mut self.cell));
				// A header row this wide is never blank: it is the header, and too wide.
				if header.len() > MAX_COLUMNS {
					return Err(ImportError::format(format!(
						"Too many columns: expected at most {MAX_COLUMNS}"
					)));
				}
			} else {
				self.table.text.push_str(js::trim(&self.cell));
				self.cell.clear();
				let end = offset(self.table.text.len())?;
				self.table.ends.push(end);
			}
		}

		self.cells += 1;
		self.any = false;
		Ok(())
	}

	/// `rows.push(row)` when `keep`, then `row = []`.
	fn end_row(&mut self, keep: bool) -> Result<(), ImportError> {
		let ends = &mut self.table.ends;

		if let Some(header) = &mut self.header {
			if keep {
				self.table.columns = header
					.iter()
					.map(|name| js::trim(name).to_lowercase())
					.collect();
				self.header = None;
			} else {
				header.clear();
			}
		} else if keep {
			while ends.len() > self.row_start {
				let before = ends.len().checked_sub(2).map_or(0, |at| ends[at]);
				if ends.last() != Some(&before) {
					break;
				}
				ends.pop();
			}
			let start = offset(self.row_start)?;
			self.table.starts.push(start);
		} else {
			let text = self.row_start.checked_sub(1).map_or(0, |at| ends[at]);
			ends.truncate(self.row_start);
			self.table.text.truncate(text as usize);
		}

		self.row_start = self.table.ends.len();
		self.cells = 0;
		self.any = false;
		Ok(())
	}
}

impl CsvTable {
	/// `parseCsvTable(text)`: a leading BOM and blank lines dropped, the first row the header.
	pub fn parse(text: &str) -> Result<Self, ImportError> {
		let content = text.strip_prefix('\u{feff}').unwrap_or(text);
		let mut reader = Reader {
			table: Self {
				columns: Vec::new(),
				text: String::new(),
				ends: Vec::new(),
				starts: Vec::new(),
			},
			header: Some(Vec::new()),
			cell: String::new(),
			cells: 0,
			first_empty: true,
			any: false,
			row_start: 0,
		};
		let mut quoted = false;
		let mut chars = content.chars().peekable();

		while let Some(c) = chars.next() {
			if quoted {
				if c != '"' {
					reader.push(c);
				} else if chars.peek() == Some(&'"') {
					reader.push('"');
					chars.next();
				} else {
					quoted = false;
				}
			} else if c == '"' {
				quoted = true;
			} else if c == ',' {
				reader.end_cell()?;
			} else if c == '\n' || c == '\r' {
				if c == '\r' && chars.peek() == Some(&'\n') {
					chars.next();
				}
				reader.end_cell()?;
				let keep = reader.cells > 1 || !reader.first_empty;
				reader.end_row(keep)?;
			} else {
				reader.push(c);
			}
		}

		// `if (cell !== '' || row.length > 0)`: the last row, which can't be blank.
		if reader.any || reader.cells > 0 {
			reader.end_cell()?;
			reader.end_row(true)?;
		}

		Ok(reader.table)
	}

	/// How many records there are.
	#[must_use]
	pub fn len(&self) -> usize {
		self.starts.len()
	}

	/// `record[column]` of record `index`: the trimmed cell (`''` past the row's end), or `None`
	/// for a column the header lacks. A name the header repeats reads its last column, as
	/// `Object.fromEntries` keeps the last.
	#[must_use]
	pub fn cell(&self, index: usize, column: &str) -> Option<&str> {
		let position = self.columns.iter().rposition(|name| name == column)?;
		let first = self.starts[index] as usize;
		let next = self
			.starts
			.get(index + 1)
			.map_or(self.ends.len(), |&start| start as usize);
		let at = first + position;

		if at >= next {
			return Some("");
		}

		let start = at.checked_sub(1).map_or(0, |before| self.ends[before]);
		Some(&self.text[start as usize..self.ends[at] as usize])
	}

	/// `columnsOf`: the English header when the file has it, else the file's own header once its
	/// first record reads as that kind of file.
	#[must_use]
	pub fn columns_of(&self, english: &[&str], is_row: fn(&[&str]) -> bool) -> Option<Vec<String>> {
		if self.columns.iter().any(|column| column == english[0]) {
			return Some(english.iter().map(|&name| name.to_owned()).collect());
		}

		if self.starts.is_empty() {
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

	/// `parseCsv` as the TS writes it, every cell built: what [`CsvTable`] must read alike.
	fn parse_csv(text: &str) -> Vec<Vec<String>> {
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

	/// `parseCsvTable` as the TS writes it: the columns and each record's cells by column.
	fn reference(text: &str) -> Result<(Vec<String>, Vec<Vec<String>>), String> {
		let mut rows = parse_csv(text);
		let names = if rows.is_empty() {
			Vec::new()
		} else {
			rows.remove(0)
		};
		if names.len() > MAX_COLUMNS {
			return Err(format!("Too many columns: expected at most {MAX_COLUMNS}"));
		}
		let columns: Vec<String> = names
			.iter()
			.map(|name| js::trim(name).to_lowercase())
			.collect();
		let records = rows
			.iter()
			.map(|row| {
				columns
					.iter()
					.map(|column| {
						let at = columns.iter().rposition(|name| name == column).unwrap_or(0);
						row.get(at).map_or("", |cell| js::trim(cell)).to_owned()
					})
					.collect()
			})
			.collect();
		Ok((columns, records))
	}

	fn read(text: &str) -> Result<(Vec<String>, Vec<Vec<String>>), String> {
		let table = CsvTable::parse(text).map_err(|error| match error {
			ImportError::Format { message, .. } => message,
			other => format!("{other:?}"),
		})?;
		let records = (0..table.len())
			.map(|index| {
				table
					.columns
					.iter()
					.map(|column| table.cell(index, column).unwrap_or("?").to_owned())
					.collect()
			})
			.collect();
		Ok((table.columns.clone(), records))
	}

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

	/// Every input of an alphabet that hits each rule, compared with the TS's two steps.
	#[test]
	fn reads_every_small_input_as_the_ts() {
		let alphabet = ['a', ' ', ',', '"', '\n', '\r', '\u{feff}', 'B'];
		let mut checked = 0;

		for length in 0..=6_u32 {
			for mut n in 0..alphabet.len().pow(length) {
				let mut text = String::new();
				for _ in 0..length {
					text.push(alphabet[n % alphabet.len()]);
					n /= alphabet.len();
				}
				assert_eq!(read(&text), reference(&text), "{text:?}");
				checked += 1;
			}
		}

		assert!(checked > 290_000);
	}

	#[test]
	fn reads_wide_rows_and_headers_as_the_ts() {
		let wide = |cells: usize| {
			(0..cells)
				.map(|i| format!("c{i}"))
				.collect::<Vec<_>>()
				.join(",")
		};
		for text in [
			format!("{}\n", wide(64)),
			format!("{}\n", wide(65)),
			format!("\n\n,\n{}", wide(65)),
			format!("a,b\n{}\n,,,,\n x ,,\n,\n", wide(200)),
			format!("{}\n{}\n", wide(64), wide(80)),
			format!("a\n{}", ",".repeat(1000)),
		] {
			assert_eq!(read(&text), reference(&text), "{text:?}");
		}
	}

	/// 5 MiB of commas under a 3-column header: every cell was a `String` (134 MB RSS).
	#[test]
	fn stores_nothing_past_the_header() {
		let mut text = String::from("Channel ID,Channel URL,Channel title\n");
		text.push_str(&",".repeat(5 * 1024 * 1024));
		let table = CsvTable::parse(&text).unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(table.len(), 1);
		assert_eq!(table.ends, [] as [u32; 0]);
		assert_eq!(table.text, "");

		// One record per line of commas, and nothing stored for its empty cells.
		let lines = format!("a,b,c\n{}", ",,,,,,,,\n".repeat(100_000));
		let table = CsvTable::parse(&lines).unwrap_or_else(|e| panic!("{e:?}"));
		assert_eq!(table.len(), 100_000);
		assert_eq!(table.ends, [] as [u32; 0]);
	}
}
