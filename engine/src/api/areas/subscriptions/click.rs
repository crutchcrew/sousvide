//! The click beacon's body, as `parseJson(request, type({ videoId: 'string' }), { maxBytes: 256 })`
//! reads it: `JSON.parse` of the decoded text ([`crate::api::body`], which takes a number past
//! `f64`, a lone surrogate and deep nesting as JavaScript does), then arktype's check and its first
//! message.

use http::StatusCode;

use crate::api::HttpError;
use crate::api::body::{self, Js};

/// What the schema keeps of a valid body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClickBody {
	/// `videoId`, or `None` when the string holds a lone surrogate (no `String` can, and no video id
	/// does either).
	pub video_id: Option<String>,
}

/// `parseJson` for `{ videoId: string }`: 400 `INVALID_JSON` when `JSON.parse` throws, 400
/// `INVALID_BODY` with arktype's message when the shape is wrong.
pub fn parse_click(bytes: &[u8]) -> Result<ClickBody, HttpError> {
	let body = body::decode(bytes)?;

	let invalid =
		|message: String| HttpError::new(StatusCode::BAD_REQUEST, "INVALID_BODY", message);

	// An array is an object to arktype, with no `videoId`
	if !matches!(body.value, Js::Object(_) | Js::Array(_)) {
		return Err(invalid(format!(
			"Invalid input: expected object, received {}",
			body.value.received()
		)));
	}

	match body.value.get("videoId") {
		None => Err(invalid(String::from(
			"videoId must be a string (was missing)",
		))),
		Some(Js::String(text)) => Ok(ClickBody {
			video_id: (!body.lone_surrogates || !text.contains('\u{FFFD}')).then(|| text.clone()),
		}),
		Some(value) => Err(invalid(format!(
			"Invalid input: expected string, received {}",
			value.received()
		))),
	}
}
