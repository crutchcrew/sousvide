//! The Rust half of the parser differential (`bench/imports/differential.ts`): every parser run on
//! each input in `$IMPORTS_DIFF_DIR`, its result written as JSON shaped like the TS's objects, for
//! the script to compare with what Bun's parsers make of the same input.
//!
//! `cargo test --lib imports::diff -- --ignored` with `IMPORTS_DIFF_DIR` set; skipped otherwise.

use std::fs::File;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use serde_json::{Value as Json, json};

use super::error::{FormatKind, ImportError};
use super::formats::{ParsedExport, parse_export};
use super::takeout::{self, HistoryEntry, Parsed, Playlist, Subscription};
use super::upload::{self, ParsedUpload};
use super::{date, rank, text, zip};

/// The `Date.now()` both sides parse with.
const NOW: f64 = 1_767_225_600_123.0;

/// A number as the script writes it: non-finite ones by their JavaScript names, `-0` as `0`.
fn number(value: f64) -> Json {
	if value.is_nan() {
		return Json::String("NaN".to_owned());
	}
	if value.is_infinite() {
		let name = if value > 0.0 { "Infinity" } else { "-Infinity" };
		return Json::String(name.to_owned());
	}
	serde_json::Number::from_f64(value + 0.0).map_or(Json::Null, Json::Number)
}

fn parsed<T>(parsed: &Parsed<T>, item: impl Fn(&T) -> Json) -> Json {
	json!({
		"items": parsed.items.iter().map(item).collect::<Vec<_>>(),
		"skipped": parsed.skipped,
	})
}

fn subscription(item: &Subscription) -> Json {
	json!({ "channelId": item.channel_id, "title": item.title })
}

fn playlist(item: &Playlist) -> Json {
	json!({
		"title": item.title,
		"kind": item.kind.map(|kind| match kind {
			takeout::SystemKind::WatchLater => "watch_later",
			takeout::SystemKind::Liked => "liked",
			takeout::SystemKind::History => "history",
		}),
		"videos": item.videos.iter().map(|video| json!({
			"videoId": video.video_id,
			"addedAt": number(video.added_at),
		})).collect::<Vec<_>>(),
	})
}

fn history(item: &HistoryEntry) -> Json {
	json!({
		"videoId": item.video_id,
		"watchedAt": number(item.watched_at),
		"title": item.title,
		"channelId": item.channel_id,
		"channelTitle": item.channel_title,
	})
}

fn export(export: &ParsedExport) -> Json {
	json!({
		"format": export.format,
		"subscriptions": parsed(&export.subscriptions, subscription),
		"playlists": parsed(&export.playlists, playlist),
		"history": parsed(&export.history, history),
	})
}

fn upload(upload: &ParsedUpload) -> Json {
	let mut value = export(&upload.export);
	value["errors"] = json!(upload.errors);
	value
}

/// The error as the script names it: the TS class, and its message.
fn error(error: &ImportError) -> Json {
	match error {
		ImportError::Format { kind, message } => {
			let name = match kind {
				FormatKind::Takeout => "TakeoutFormatError",
				FormatKind::Unrecognized => "UnrecognizedFormatError",
				FormatKind::NoTakeoutData { from_takeout } => {
					return json!({
						"error": "NoTakeoutDataError",
						"message": message,
						"fromTakeout": from_takeout,
					});
				}
				FormatKind::MissingNewPipe => "MissingNewPipeDatabaseError",
			};
			json!({ "error": name, "message": message })
		}
		other => json!({ "error": "Error", "message": format!("{other:?}") }),
	}
}

fn outcome<T>(result: Result<T, ImportError>, ok: impl Fn(&T) -> Json) -> Json {
	match result {
		Ok(value) => ok(&value),
		Err(cause) => error(&cause),
	}
}

fn dump(path: &Path) -> Result<Json, ImportError> {
	let cancel = Arc::new(AtomicBool::new(false));
	let bytes = std::fs::read(path)?;
	let content = text::decode(&bytes);
	let name = path
		.file_name()
		.and_then(|name| name.to_str())
		.unwrap_or_default()
		.trim_end_matches(".in");
	let file = File::open(path)?;
	// The script names the `Date.parse` corpus `<n> corpus.dates.in`.
	let dates = path.to_string_lossy().ends_with(" corpus.dates.in");
	let lines: Vec<Json> = content
		.lines()
		.map(|line| date::parse(line).map_or(Json::Null, number))
		.collect();

	Ok(json!({
		"upload": outcome(upload::parse_upload(&file, path, &cancel, NOW), upload),
		"export": outcome(parse_export(&bytes, NOW, &cancel), export),
		"subscriptions": outcome(takeout::parse_subscriptions(&content), |value| parsed(value, subscription)),
		"playlist": outcome(takeout::parse_playlist(name, &content, NOW), |value| match value {
			Some((list, skipped)) => json!({ "playlist": playlist(list), "skipped": skipped }),
			None => Json::Null,
		}),
		"history": outcome(
			takeout::parse_watch_history(&mut zip::FileChunks { file: &file, position: 0 }, &cancel),
			|value| parsed(value, history),
		),
		"dates": if dates { Json::Array(lines) } else { Json::Null },
	}))
}

#[test]
#[ignore = "run by bench/imports/differential.ts"]
fn dump_for_the_differential() -> Result<(), Box<dyn std::error::Error>> {
	let Some(directory) = std::env::var_os("IMPORTS_DIFF_DIR") else {
		return Ok(());
	};

	let directory = Path::new(&directory);
	let cases = std::fs::read(directory.join("ranks.cases"))?;
	let cases: Vec<serde_json::Map<String, Json>> = serde_json::from_slice(&cases)?;
	let ranks: Vec<Json> = cases
		.iter()
		.map(|case| {
			let first = case.get("first").and_then(Json::as_str);
			let count = case.get("count").and_then(Json::as_u64).unwrap_or_default();
			match rank::keys_above(first, usize::try_from(count).unwrap_or_default()) {
				Ok(keys) => json!({ "keys": keys }),
				Err(message) => json!({ "error": message }),
			}
		})
		.collect();
	std::fs::write(
		directory.join("ranks.rust.json"),
		serde_json::to_vec(&ranks)?,
	)?;

	for entry in std::fs::read_dir(directory)? {
		let path = entry?.path();
		if path.extension().is_some_and(|extension| extension == "in") {
			let value = dump(&path).map_err(|cause| format!("{}: {cause:?}", path.display()))?;
			std::fs::write(
				path.with_extension("rust.json"),
				serde_json::to_vec(&value)?,
			)?;
		}
	}

	Ok(())
}
