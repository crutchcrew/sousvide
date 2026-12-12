//! The cursor of a page of a library playlist (`server/cursor.ts` with `playlist-entries.ts`'s
//! kind): `sv1.` and the base64url JSON `{"k":"playlist-entries:<id>","p":{"rank":"<rank>"}}`. It is
//! not signed; the rank is a keyset bound like any other parameter.

use http::StatusCode;

use crate::api::HttpError;
use crate::api::body::{Js, parse};
use crate::api::json::string;
use crate::js::{Alphabet, from_base64, to_base64url};

const PREFIX: &str = "sv1.";

fn kind(playlist_id: &str) -> String {
	format!("playlist-entries:{playlist_id}")
}

/// `encodeCursor(entriesCursor(playlistId), { rank })`.
#[must_use]
pub fn encode(playlist_id: &str, rank: &str) -> String {
	let json = format!(
		r#"{{"k":{},"p":{{"rank":{}}}}}"#,
		string(&kind(playlist_id)),
		string(rank)
	);

	format!("{PREFIX}{}", to_base64url(json.as_bytes()))
}

fn invalid() -> HttpError {
	HttpError::new(StatusCode::BAD_REQUEST, "INVALID_CURSOR", "Invalid cursor")
}

/// `decodeCursor(entriesCursor(playlistId), cursor).rank`: 400 `INVALID_CURSOR` for anything that
/// is not this playlist's cursor.
pub fn decode(playlist_id: &str, cursor: &str) -> Result<String, HttpError> {
	let bytes = cursor
		.strip_prefix(PREFIX)
		.and_then(|rest| from_base64(rest, Alphabet::Url))
		.ok_or_else(invalid)?;
	// `new TextDecoder().decode`: lossy, one leading BOM dropped
	let text = String::from_utf8_lossy(&bytes);
	let envelope = parse(text.strip_prefix('\u{FEFF}').unwrap_or(&text)).ok_or_else(invalid)?;

	// `{ k: 'string', p: 'unknown' }`, then the kind's name and `{ rank: 'string > 0' }`
	let (Some(Js::String(name)), Some(payload)) = (envelope.get("k"), envelope.get("p")) else {
		return Err(invalid());
	};

	if *name != kind(playlist_id) {
		return Err(invalid());
	}

	match payload.get("rank") {
		Some(Js::String(rank)) if !rank.is_empty() => Ok(rank.clone()),
		_ => Err(invalid()),
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn round_trips_the_app_s_cursor() {
		// `encodeCursor` in the app, for playlist `WLu1` and rank `a0`
		let app = "sv1.eyJrIjoicGxheWxpc3QtZW50cmllczpXTHUxIiwicCI6eyJyYW5rIjoiYTAifX0";
		assert_eq!(encode("WLu1", "a0"), app);
		assert_eq!(decode("WLu1", app).as_deref(), Ok("a0"));
		assert!(decode("WLu2", app).is_err());
		assert!(decode("WLu1", "a0").is_err());
		assert!(decode("WLu1", "sv1.!!").is_err());

		for json in [
			r#"{"k":"playlist-entries:WLu1"}"#,
			r#"{"k":"playlist-entries:WLu1","p":{"rank":""}}"#,
			r#"{"k":"playlist-entries:WLu1","p":{"rank":1}}"#,
			r#"["playlist-entries:WLu1"]"#,
		] {
			let cursor = format!("sv1.{}", to_base64url(json.as_bytes()));
			assert!(decode("WLu1", &cursor).is_err(), "{json}");
		}

		let extra = format!(
			"sv1.{}",
			to_base64url(br#"{"p":{"rank":"b1","x":1},"k":"playlist-entries:WLu1","z":0}"#)
		);
		assert_eq!(decode("WLu1", &extra).as_deref(), Ok("b1"));
	}
}
