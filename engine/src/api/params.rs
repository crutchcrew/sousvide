//! Path and query parameters, as `server/http-params.ts` parses them: the same shapes, the same
//! error codes and messages.
//!
//! Watch out: the app has two video-id shapes. `videoIdParam` uses `lib/video-query.ts`'s
//! `VIDEO_ID` (eleven of `[A-Za-z0-9_-]`, the last one of `[AEIMQUYcgkosw048]`), which is stricter
//! than the Invidious media routes' `isVideoId` ([`crate::auth::media_url::is_video_id`]). API routes
//! use [`video_id_param`].

use http::StatusCode;

use super::error::HttpError;

fn is_id_byte(byte: u8) -> bool {
	byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-'
}

/// `isVideoId` of `lib/video-query.ts`: `/^[A-Za-z0-9_-]{10}[AEIMQUYcgkosw048]$/`.
#[must_use]
pub fn is_video_id(value: &str) -> bool {
	let bytes = value.as_bytes();

	bytes.len() == 11
		&& bytes[..10].iter().copied().all(is_id_byte)
		&& b"AEIMQUYcgkosw048".contains(&bytes[10])
}

/// `isChannelId`: `/^UC[\w-]{22}$/`.
#[must_use]
pub fn is_channel_id(value: &str) -> bool {
	value.len() == 24 && value.starts_with("UC") && value.bytes().skip(2).all(is_id_byte)
}

/// `isListId`: `/^[A-Za-z0-9_-]{2,64}$/`, which covers `WL`, `LL`, `HL`, library ids and YouTube's.
#[must_use]
pub fn is_list_id(value: &str) -> bool {
	(2..=64).contains(&value.len()) && value.bytes().all(is_id_byte)
}

/// `videoIdParam`: 400 `INVALID_VIDEO_ID`.
pub fn video_id_param(value: Option<&str>) -> Result<String, HttpError> {
	value
		.filter(|id| is_video_id(id))
		.map(str::to_owned)
		.ok_or_else(|| {
			HttpError::new(
				StatusCode::BAD_REQUEST,
				"INVALID_VIDEO_ID",
				"Invalid video id",
			)
		})
}

/// `channelIdParam`: 400 `INVALID_CHANNEL_ID`.
pub fn channel_id_param(value: Option<&str>) -> Result<String, HttpError> {
	value
		.filter(|id| is_channel_id(id))
		.map(str::to_owned)
		.ok_or_else(|| {
			HttpError::new(
				StatusCode::BAD_REQUEST,
				"INVALID_CHANNEL_ID",
				"Invalid channel id",
			)
		})
}

/// `playlistIdParam`: 400 `INVALID_PLAYLIST_ID`.
pub fn playlist_id_param(value: Option<&str>) -> Result<String, HttpError> {
	value
		.filter(|id| is_list_id(id))
		.map(str::to_owned)
		.ok_or_else(|| {
			HttpError::new(
				StatusCode::BAD_REQUEST,
				"INVALID_PLAYLIST_ID",
				"Invalid playlist id",
			)
		})
}

/// `url.searchParams.get(name)`: the first value, `+` and percent-escapes decoded.
#[must_use]
pub fn query_string(query: Option<&str>, name: &str) -> Option<String> {
	url::form_urlencoded::parse(query?.as_bytes())
		.find(|(key, _)| key == name)
		.map(|(_, value)| value.into_owned())
}

/// `queryInt`: an integer within `min..=max`, `default` when absent, else 400 `BAD_REQUEST`
/// `Invalid <name>`.
pub fn query_int(
	query: Option<&str>,
	name: &str,
	min: i64,
	max: i64,
	default: i64,
) -> Result<i64, HttpError> {
	let Some(raw) = query_string(query, name) else {
		return Ok(default);
	};

	// `/^-?\d+$/u` and `Number.isSafeInteger(Number(raw))`
	let digits = raw.strip_prefix('-').unwrap_or(&raw);
	let shaped = !digits.is_empty() && digits.bytes().all(|byte| byte.is_ascii_digit());
	let value = shaped
		.then(|| crate::js::number(&raw))
		.filter(|value| crate::js::is_safe_integer(*value));

	#[expect(
		clippy::cast_possible_truncation,
		reason = "a safe integer fits an i64 exactly"
	)]
	match value.map(|value| value as i64) {
		Some(value) if (min..=max).contains(&value) => Ok(value),
		_ => Err(HttpError::new(
			StatusCode::BAD_REQUEST,
			"BAD_REQUEST",
			format!("Invalid {name}"),
		)),
	}
}

/// `queryEnum`: one of `values`, `fallback` when absent, else 400 `BAD_REQUEST` `Invalid <name>`.
pub fn query_enum<'a>(
	query: Option<&str>,
	name: &str,
	values: &[&'a str],
	fallback: &'a str,
) -> Result<&'a str, HttpError> {
	let Some(raw) = query_string(query, name) else {
		return Ok(fallback);
	};

	values
		.iter()
		.find(|value| **value == raw)
		.copied()
		.ok_or_else(|| {
			HttpError::new(
				StatusCode::BAD_REQUEST,
				"BAD_REQUEST",
				format!("Invalid {name}"),
			)
		})
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn ids_take_the_app_s_shapes() {
		assert!(is_video_id("dQw4w9WgXcQ"));
		// The last character carries only 4 bits of a YouTube id
		assert!(!is_video_id("dQw4w9WgXcB"));
		assert!(!is_video_id("dQw4w9WgXc"));
		assert!(is_channel_id("UCuAXFkgsw1L7xaCfnd5JJOw"));
		assert!(!is_channel_id("UCuAXFkgsw1L7xaCfnd5JJO"));
		assert!(!is_channel_id("XXuAXFkgsw1L7xaCfnd5JJOw"));
		assert!(is_list_id("WL"));
		assert!(!is_list_id("W"));
		assert_eq!(
			video_id_param(Some("nope")).map_err(|e| e.body()),
			Err(r#"{"error":{"code":"INVALID_VIDEO_ID","message":"Invalid video id"}}"#.to_owned())
		);
	}

	#[test]
	fn query_parameters_parse_like_url_search_params() {
		assert_eq!(
			query_string(Some("a=1&a=2&b=x+y%21"), "a").as_deref(),
			Some("1")
		);
		assert_eq!(query_string(Some("b=x+y%21"), "b").as_deref(), Some("x y!"));
		assert_eq!(query_int(Some("n=5"), "n", 1, 10, 3), Ok(5));
		assert_eq!(query_int(None, "n", 1, 10, 3), Ok(3));
		assert!(query_int(Some("n=5.0"), "n", 1, 10, 3).is_err());
		assert!(query_int(Some("n=11"), "n", 1, 10, 3).is_err());
		assert!(query_int(Some("n=99999999999999999999"), "n", 1, i64::MAX, 3).is_err());
		assert_eq!(query_enum(Some("s=b"), "s", &["a", "b"], "a"), Ok("b"));
		assert!(query_enum(Some("s=c"), "s", &["a", "b"], "a").is_err());
	}
}
