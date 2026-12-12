//! The request bodies of the library routes, checked as `parseJson` checks them: `JSON.parse`
//! ([`crate::api::body`]), then the route's arktype schema with `firstValidationMessage`.
//!
//! The schema messages were taken from the app's schemas run through arktype: a non-object root is
//! "Invalid input: expected object, received …", the first invalid key in the schema's declaration
//! order is the one reported (arktype's `json` lists optional keys sorted, but it checks them as
//! declared, required and optional alike), and any invalid `privacy` gets `enumType`'s "Invalid
//! option: expected one of …".

use http::StatusCode;

use crate::api::HttpError;
pub use crate::api::body::Js;

fn invalid(message: impl Into<std::borrow::Cow<'static, str>>) -> HttpError {
	HttpError::new(StatusCode::BAD_REQUEST, "INVALID_BODY", message)
}

/// The root must be an object (an array is one, with none of the keys).
pub(crate) fn object(body: &Js) -> Result<(), HttpError> {
	match body {
		Js::Array(_) | Js::Object(_) => Ok(()),
		other => Err(invalid(format!(
			"Invalid input: expected object, received {}",
			other.received()
		))),
	}
}

/// An optional `'string'` key.
pub(crate) fn optional_string(body: &Js, key: &str) -> Result<Option<String>, HttpError> {
	match body.get(key) {
		None => Ok(None),
		Some(Js::String(text)) => Ok(Some(text.clone())),
		Some(other) => Err(invalid(format!(
			"Invalid input: expected string, received {}",
			other.received()
		))),
	}
}

/// `PLAYLIST_PRIVACY`.
pub const PRIVACY: [&str; 3] = ["public", "unlisted", "private"];

/// An optional `enumType(PLAYLIST_PRIVACY)` key.
fn optional_privacy(body: &Js) -> Result<Option<&'static str>, HttpError> {
	match body.get("privacy") {
		None => Ok(None),
		Some(Js::String(text)) if PRIVACY.contains(&text.as_str()) => {
			Ok(PRIVACY.iter().copied().find(|value| value == text))
		}
		Some(_) => Err(invalid(
			r#"Invalid option: expected one of "public"|"unlisted"|"private""#,
		)),
	}
}

/// The body of `POST /api/playlists` and `PATCH /api/playlists/<id>` (`source` only on `POST`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PlaylistBody {
	pub title: Option<String>,
	pub description: Option<String>,
	pub privacy: Option<&'static str>,
	pub source: Option<String>,
}

/// `createSchema` (`with_source`) or `updateSchema`. arktype reports the first invalid key in the
/// schema's declaration order (title, description, privacy, source), not the body's order or the
/// sorted order its `json` shows; checked against arktype 3.0.5.
pub fn playlist_body(body: &Js, with_source: bool) -> Result<PlaylistBody, HttpError> {
	object(body)?;

	let title = optional_string(body, "title")?;
	let description = optional_string(body, "description")?;
	let privacy = optional_privacy(body)?;
	let source = if with_source {
		optional_string(body, "source")?
	} else {
		None
	};

	Ok(PlaylistBody {
		title,
		description,
		privacy,
		source,
	})
}

/// `moveSchema`: `{ after: <video id> | null }`.
pub fn move_body(body: &Js) -> Result<Option<String>, HttpError> {
	object(body)?;

	match body.get("after") {
		None => Err(invalid("after must be a string or null (was missing)")),
		Some(Js::Null) => Ok(None),
		Some(Js::String(id)) if crate::api::params::is_video_id(id) => Ok(Some(id.clone())),
		Some(Js::String(_)) => Err(invalid("a video id or null")),
		Some(_) => Err(invalid("after must be a string or null")),
	}
}

/// The body of `PATCH /api/watch/<id>` (`ViewerStatePatch`).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct ViewerPatch {
	/// `-1`, `0` or `1` (`-0` reads as `0`, as `===` sees it).
	pub rating: Option<i64>,
	pub played: bool,
	/// Seconds, finite and not negative.
	pub progress: Option<f64>,
	pub watched: bool,
}

impl ViewerPatch {
	/// `HISTORY_FIELDS`: the fields that spend the `progress` bucket.
	#[must_use]
	pub fn writes_history(&self) -> bool {
		self.played || self.progress.is_some() || self.watched
	}

	/// The fields that make `updateViewerState` fetch the video first.
	#[must_use]
	pub fn fetches_video(&self) -> bool {
		self.rating.is_some() || self.played || self.watched
	}
}

fn optional_true(body: &Js, key: &str) -> Result<bool, HttpError> {
	match body.get(key) {
		None => Ok(false),
		Some(Js::Bool(true)) => Ok(true),
		Some(_) => Err(invalid(format!("{key} must be true"))),
	}
}

/// `patchSchema`, its keys checked in declaration order (rating, played, progress, watched), as
/// arktype does.
pub fn viewer_patch(body: &Js) -> Result<ViewerPatch, HttpError> {
	object(body)?;

	let rating = match body.get("rating") {
		None => None,
		// `z.literal`: `===`, so `-0` is `0`
		Some(Js::Number(value)) if (-1.0..=1.0).contains(value) && value.fract() == 0.0 =>
		{
			#[expect(clippy::cast_possible_truncation, reason = "-1, 0 or 1")]
			Some(*value as i64)
		}
		Some(_) => return Err(invalid("rating must be 0, 1 or -1")),
	};
	let played = optional_true(body, "played")?;
	let progress = match body.get("progress") {
		None => None,
		Some(Js::Number(value)) if !value.is_finite() || value.is_nan() => {
			return Err(invalid(format!(
				"Invalid input: expected number, received {}",
				Js::Number(*value).received()
			)));
		}
		Some(Js::Number(value)) if *value < 0.0 => {
			return Err(invalid("Too small: expected number to be >=0"));
		}
		// `-0` passes `>= 0`; SQLite stores it as 0 either way
		Some(Js::Number(value)) => Some(*value + 0.0),
		Some(other) => {
			return Err(invalid(format!(
				"Invalid input: expected number, received {}",
				other.received()
			)));
		}
	};
	let watched = optional_true(body, "watched")?;

	Ok(ViewerPatch {
		rating,
		played,
		progress,
		watched,
	})
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::api::body::parse;

	fn message(result: Result<impl std::fmt::Debug, HttpError>) -> String {
		match result {
			Ok(value) => format!("OK {value:?}"),
			Err(error) => error.message.into_owned(),
		}
	}

	fn js(text: &str) -> Js {
		parse(text).unwrap_or_else(|| panic!("{text}"))
	}

	/// The messages arktype gives for the app's schemas (`firstValidationMessage`).
	#[test]
	fn schema_messages_match_arktype() {
		let create = |text: &str| message(playlist_body(&js(text), true));
		assert_eq!(
			create("null"),
			"Invalid input: expected object, received null"
		);
		assert_eq!(
			create("\"x\""),
			"Invalid input: expected object, received string"
		);
		assert_eq!(
			create("true"),
			"Invalid input: expected object, received boolean"
		);
		assert!(create("[1]").starts_with("OK"));
		assert_eq!(
			create(r#"{"title":1e999}"#),
			"Invalid input: expected string, received Infinity"
		);
		assert_eq!(
			create(r#"{"title":[]}"#),
			"Invalid input: expected string, received object"
		);
		// The first invalid key in declaration order: title, description, privacy, source (the
		// answers of the app's schemas through arktype 3.0.5, for these exact bodies)
		assert_eq!(
			create(r#"{"privacy":"x","title":true}"#),
			"Invalid input: expected string, received boolean"
		);
		assert_eq!(
			create(r#"{"source":1,"title":true}"#),
			"Invalid input: expected string, received boolean"
		);
		assert_eq!(
			create(r#"{"description":1,"title":true}"#),
			"Invalid input: expected string, received boolean"
		);
		assert_eq!(
			create(r#"{"source":1,"privacy":"x"}"#),
			r#"Invalid option: expected one of "public"|"unlisted"|"private""#
		);
		assert_eq!(
			create(r#"{"privacy":"x","description":true}"#),
			"Invalid input: expected string, received boolean"
		);
		assert_eq!(
			create(r#"{"source":1,"privacy":2,"description":3,"title":false}"#),
			"Invalid input: expected string, received boolean"
		);
		let update = |text: &str| message(playlist_body(&js(text), false));
		assert_eq!(
			update(r#"{"privacy":"x","title":true}"#),
			"Invalid input: expected string, received boolean"
		);
		assert!(update(r#"{"source":1}"#).starts_with("OK"));

		let moved = |text: &str| message(move_body(&js(text)));
		assert_eq!(moved("{}"), "after must be a string or null (was missing)");
		assert_eq!(moved("[]"), "after must be a string or null (was missing)");
		assert_eq!(moved(r#"{"after":1}"#), "after must be a string or null");
		assert_eq!(moved(r#"{"after":"dQw4w9WgXcB"}"#), "a video id or null");
		assert_eq!(moved(r#"{"after":null}"#), "OK None");

		let patch = |text: &str| message(viewer_patch(&js(text)));
		assert_eq!(
			patch(r#"{"played":false,"rating":2}"#),
			"rating must be 0, 1 or -1"
		);
		assert_eq!(patch(r#"{"rating":"1"}"#), "rating must be 0, 1 or -1");
		assert_eq!(
			patch(r#"{"progress":-1,"played":false}"#),
			"played must be true"
		);
		assert_eq!(
			patch(r#"{"watched":0,"progress":"x","played":1}"#),
			"played must be true"
		);
		assert_eq!(
			patch(r#"{"watched":0,"rating":5}"#),
			"rating must be 0, 1 or -1"
		);
		assert_eq!(
			patch(r#"{"watched":false,"progress":-1}"#),
			"Too small: expected number to be >=0"
		);
		assert_eq!(
			patch(r#"{"progress":1e400}"#),
			"Invalid input: expected number, received Infinity"
		);
		assert_eq!(
			patch(r#"{"progress":"1"}"#),
			"Invalid input: expected number, received string"
		);
		assert_eq!(
			patch(r#"{"progress":-0,"rating":-0}"#),
			"OK ViewerPatch { rating: Some(0), played: false, progress: Some(0.0), watched: false }"
		);
	}
}
