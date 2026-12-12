//! An upload, recognized from its content and parsed (`features/import/server/file.ts`), and the
//! JSON the import routes answer with, key for key in the TS's order.

use std::fs::File;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;

use super::error::{FormatKind, ImportError};
use super::formats::{ParsedExport, parse_export};
use super::store::{MergeMode, Store};
use super::takeout::{Parsed, parse_playlist, parse_subscriptions, parse_watch_history};
use super::zip::{self, Archive, HTML_HISTORY};

/// `ParsedUpload`: what an upload held, and the files in it that couldn't be read.
pub struct ParsedUpload {
	pub export: ParsedExport,
	pub errors: Vec<String>,
}

/// The kinds of data an export can hold (`IMPORT_SECTIONS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Section {
	Subscriptions,
	Playlists,
	History,
}

impl Section {
	pub const ALL: [Self; 3] = [Self::Subscriptions, Self::Playlists, Self::History];

	#[must_use]
	pub fn parse(value: &str) -> Option<Self> {
		match value {
			"subscriptions" => Some(Self::Subscriptions),
			"playlists" => Some(Self::Playlists),
			"history" => Some(Self::History),
			_ => None,
		}
	}

	#[must_use]
	pub fn name(self) -> &'static str {
		match self {
			Self::Subscriptions => "subscriptions",
			Self::Playlists => "playlists",
			Self::History => "history",
		}
	}
}

fn check(cancel: &AtomicBool) -> Result<(), ImportError> {
	if cancel.load(Ordering::Relaxed) {
		Err(ImportError::Aborted)
	} else {
		Ok(())
	}
}

/// `parseTakeout`: the Google Takeout `.zip`, or loose Takeout files packed as one.
pub fn parse_takeout(
	file: &File,
	cancel: &AtomicBool,
	now: f64,
) -> Result<ParsedUpload, ImportError> {
	let source = Archive::new(file)?;
	let entries = source.entries()?;
	let archive = zip::read_takeout(&source, &entries)?;
	let mut errors = Vec::new();
	let mut playlists = Parsed::default();

	for (name, csv) in &archive.playlists {
		match parse_playlist(name, csv, now) {
			Ok(Some((playlist, skipped))) => {
				playlists.items.push(playlist);
				playlists.skipped += skipped;
			}
			Ok(None) => {}
			Err(ImportError::Format { message, .. }) => errors.push(message),
			Err(error) => return Err(error),
		}
	}

	if archive.history.is_none() && archive.html_history {
		errors.push(HTML_HISTORY.to_owned());
	}

	let subscriptions = match &archive.subscriptions {
		Some(csv) => parse_subscriptions(csv)?,
		None => Parsed::default(),
	};
	let history = match archive.history {
		Some(mut stream) => parse_watch_history(stream.as_mut(), cancel)?,
		None => Parsed::default(),
	};

	Ok(ParsedUpload {
		export: ParsedExport {
			format: "Google Takeout",
			subscriptions,
			playlists,
			history,
		},
		errors,
	})
}

/// `parseUpload`: a ZIP is a Takeout when it holds Takeout's files or its `Takeout/` folder, and
/// otherwise a `NewPipe` export; anything else goes through `parseExport`.
pub fn parse_upload(
	file: &File,
	path: &std::path::Path,
	cancel: &Arc<AtomicBool>,
	now: f64,
) -> Result<ParsedUpload, ImportError> {
	let bytes = || -> Result<Vec<u8>, ImportError> { Ok(std::fs::read(path)?) };
	let mut head = [0_u8; 4];
	let zip = std::os::unix::fs::FileExt::read_exact_at(file, &mut head, 0).is_ok()
		&& &head == b"PK\x03\x04";

	if zip {
		match parse_takeout(file, cancel, now) {
			Err(ImportError::Format {
				kind: FormatKind::NoTakeoutData {
					from_takeout: false,
				},
				..
			}) => {}
			other => return other,
		}

		check(cancel)?;

		return match parse_export(&bytes()?, now, cancel) {
			Ok(export) => Ok(ParsedUpload {
				export,
				errors: Vec::new(),
			}),
			Err(ImportError::Format {
				kind: FormatKind::MissingNewPipe,
				message,
			}) => Err(ImportError::of_kind(FormatKind::Unrecognized, message)),
			Err(error) => Err(error),
		};
	}

	check(cancel)?;

	Ok(ParsedUpload {
		export: parse_export(&bytes()?, now, cancel)?,
		errors: Vec::new(),
	})
}

/// `ImportPreview`.
#[derive(Serialize)]
pub struct Preview<'a> {
	format: &'a str,
	counts: PreviewCounts,
	errors: &'a [String],
}

#[derive(Serialize)]
struct PreviewCounts {
	subscriptions: usize,
	playlists: usize,
	history: usize,
}

/// `previewOf`.
#[must_use]
pub fn preview_of(parsed: &ParsedUpload) -> Preview<'_> {
	Preview {
		format: parsed.export.format,
		counts: PreviewCounts {
			subscriptions: parsed.export.subscriptions.items.len(),
			playlists: parsed.export.playlists.items.len(),
			history: parsed.export.history.items.len(),
		},
		errors: &parsed.errors,
	}
}

/// `sectionsFound`: the kinds of data the upload really holds.
#[must_use]
pub fn sections_found(parsed: &ParsedUpload) -> Vec<Section> {
	let export = &parsed.export;

	Section::ALL
		.into_iter()
		.filter(|section| match section {
			Section::Subscriptions => !export.subscriptions.items.is_empty(),
			Section::Playlists => !export.playlists.items.is_empty(),
			Section::History => !export.history.items.is_empty(),
		})
		.collect()
}

/// A section's counts. `playlists` comes first when the playlists were imported, after `existing`
/// when they weren't (`{ ...none, playlists: 0 }`), as the TS spreads them.
/// A cancelled save adds `unsaved` last (the engine only: Bun's save always ends).
#[derive(Serialize)]
#[serde(untagged)]
pub enum SectionCounts {
	Plain {
		added: i64,
		existing: i64,
		skipped: i64,
		#[serde(skip_serializing_if = "Option::is_none")]
		unsaved: Option<i64>,
	},
	Playlists {
		playlists: i64,
		added: i64,
		existing: i64,
		skipped: i64,
		#[serde(skip_serializing_if = "Option::is_none")]
		unsaved: Option<i64>,
	},
	PlaylistsNone {
		added: i64,
		existing: i64,
		playlists: i64,
		skipped: i64,
	},
}

/// What a cancel left unsaved, said only when it left something: the result then ends with
/// `"cancelled": true, "unsaved": n`. Bun has no such result: its save always ends.
#[derive(Serialize, Default, Clone, Copy)]
pub struct Stopped {
	#[serde(skip_serializing_if = "std::ops::Not::not")]
	pub cancelled: bool,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub unsaved: Option<i64>,
}

impl Stopped {
	/// `unsaved` rows never written.
	#[must_use]
	pub fn of(unsaved: i64) -> Self {
		if unsaved > 0 {
			Self {
				cancelled: true,
				unsaved: Some(unsaved),
			}
		} else {
			Self::default()
		}
	}
}

#[derive(Serialize)]
pub struct Sections {
	subscriptions: SectionCounts,
	playlists: SectionCounts,
	history: SectionCounts,
}

/// `ImportResult` of a file import.
#[derive(Serialize)]
pub struct ImportResult {
	format: &'static str,
	sections: Sections,
	playlists: i64,
	added: i64,
	existing: i64,
	skipped: i64,
	errors: Vec<String>,
	#[serde(flatten)]
	stopped: Stopped,
}

impl ImportResult {
	/// Subscriptions saved or already there, for the warm-up (`added + existing`), when chosen.
	#[must_use]
	pub fn subscriptions_saved(&self) -> i64 {
		match self.sections.subscriptions {
			SectionCounts::Plain {
				added, existing, ..
			} => added + existing,
			_ => 0,
		}
	}
}

fn int(n: usize) -> i64 {
	i64::try_from(n).unwrap_or(i64::MAX)
}

/// `importParsed` (`importUpload` when `errors` are the upload's): the chosen kinds written.
pub fn import_parsed(
	store: &mut Store<'_>,
	user_id: &str,
	parsed: &ParsedUpload,
	selected: &[Section],
	errors: Vec<String>,
) -> Result<ImportResult, ImportError> {
	let export = &parsed.export;
	let chosen = |section| selected.contains(&section);

	let (subscriptions, subscriptions_skipped) = if chosen(Section::Subscriptions) {
		(
			store.subscriptions(user_id, &export.subscriptions.items)?,
			int(export.subscriptions.skipped),
		)
	} else {
		(super::store::Counts::default(), 0)
	};

	let playlists = if chosen(Section::Playlists) {
		let counts = store.playlists(user_id, &export.playlists.items)?;
		(
			SectionCounts::Playlists {
				playlists: counts.playlists,
				added: counts.added,
				existing: counts.existing,
				skipped: int(export.playlists.skipped),
				unsaved: Stopped::of(counts.unsaved).unsaved,
			},
			counts.playlists,
			counts.added,
			counts.existing,
			int(export.playlists.skipped),
			counts.unsaved,
		)
	} else {
		(
			SectionCounts::PlaylistsNone {
				added: 0,
				existing: 0,
				playlists: 0,
				skipped: 0,
			},
			0,
			0,
			0,
			0,
			0,
		)
	};

	let (history, history_skipped) = if chosen(Section::History) {
		let mode = if export.format == "Invidious" {
			MergeMode::InsertOnly
		} else {
			MergeMode::Latest
		};
		let counts = store.history(user_id, &export.history.items, mode)?;
		(counts, int(export.history.skipped) + counts.capped)
	} else {
		(super::store::HistoryCounts::default(), 0)
	};

	let (
		_,
		playlist_count,
		playlists_added,
		playlists_existing,
		playlists_skipped,
		playlists_unsaved,
	) = playlists;
	let unsaved = subscriptions.unsaved + playlists_unsaved + history.unsaved;
	let added = subscriptions.added + playlists_added + history.added;
	let existing = subscriptions.existing + playlists_existing + history.existing;
	let skipped = subscriptions_skipped + playlists_skipped + history_skipped;

	Ok(ImportResult {
		format: export.format,
		sections: Sections {
			subscriptions: SectionCounts::Plain {
				added: subscriptions.added,
				existing: subscriptions.existing,
				skipped: subscriptions_skipped,
				unsaved: Stopped::of(subscriptions.unsaved).unsaved,
			},
			playlists: playlists.0,
			history: SectionCounts::Plain {
				added: history.added,
				existing: history.existing,
				skipped: history_skipped,
				unsaved: Stopped::of(history.unsaved).unsaved,
			},
		},
		playlists: playlist_count,
		added,
		existing,
		skipped,
		errors,
		stopped: Stopped::of(unsaved),
	})
}

/// The answer of `POST /api/imports/subscriptions` and `/history`: `{ added, existing, skipped,
/// errors }`.
#[derive(Serialize)]
pub struct KindResult {
	pub added: i64,
	pub existing: i64,
	pub skipped: i64,
	pub errors: Vec<String>,
	#[serde(flatten)]
	pub stopped: Stopped,
}

/// The answer of `POST /api/imports/playlists`.
#[derive(Serialize)]
pub struct PlaylistsResult {
	pub playlists: i64,
	pub added: i64,
	pub existing: i64,
	pub skipped: i64,
	pub errors: Vec<String>,
	#[serde(flatten)]
	pub stopped: Stopped,
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn spreads_the_keys_in_the_ts_order() {
		let none = serde_json::to_string(&SectionCounts::PlaylistsNone {
			added: 0,
			existing: 0,
			playlists: 0,
			skipped: 0,
		})
		.unwrap_or_default();
		assert_eq!(
			none,
			r#"{"added":0,"existing":0,"playlists":0,"skipped":0}"#
		);

		let result = |stopped| {
			serde_json::to_string(&KindResult {
				added: 1,
				existing: 2,
				skipped: 3,
				errors: Vec::new(),
				stopped,
			})
			.unwrap_or_default()
		};
		assert_eq!(
			result(Stopped::of(0)),
			r#"{"added":1,"existing":2,"skipped":3,"errors":[]}"#
		);
		assert_eq!(
			result(Stopped::of(4)),
			r#"{"added":1,"existing":2,"skipped":3,"errors":[],"cancelled":true,"unsaved":4}"#
		);
	}
}
