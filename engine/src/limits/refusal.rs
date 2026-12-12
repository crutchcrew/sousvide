//! The responses limits and gates refuse with, independent of any HTTP framework.

use http::header::{CONTENT_TYPE, RETRY_AFTER};
use http::{HeaderMap, HeaderValue, StatusCode};

/// The body of every 429 (`tooManyRequests`).
pub const RATE_LIMITED_BODY: &str =
	r#"{"error":{"code":"RATE_LIMITED","message":"Too many requests. Try again later"}}"#;

/// A refusal: status, headers and a static body, as the app sends it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
	pub status: StatusCode,
	pub headers: HeaderMap,
	pub body: &'static str,
}

impl Refusal {
	/// `tooManyRequests`: 429, `Retry-After` in seconds and the standard JSON error body.
	#[must_use]
	pub fn too_many_requests(retry_after: u64) -> Self {
		let mut headers = HeaderMap::new();
		headers.insert(
			CONTENT_TYPE,
			HeaderValue::from_static("application/json;charset=utf-8"),
		);
		headers.insert(RETRY_AFTER, HeaderValue::from(retry_after));

		Self {
			status: StatusCode::TOO_MANY_REQUESTS,
			headers,
			body: RATE_LIMITED_BODY,
		}
	}

	/// The player proxy's 401 (`new Response('sign in', { status: 401 })`). On a bearer path the app's
	/// middleware adds `WWW-Authenticate` (see [`bearer_challenge`](crate::auth::identity::bearer_challenge)).
	#[must_use]
	pub fn sign_in() -> Self {
		let mut headers = HeaderMap::new();
		headers.insert(
			CONTENT_TYPE,
			HeaderValue::from_static("text/plain;charset=utf-8"),
		);

		Self {
			status: StatusCode::UNAUTHORIZED,
			headers,
			body: "sign in",
		}
	}

	/// The `Retry-After` seconds, if this refusal carries one.
	#[must_use]
	pub fn retry_after(&self) -> Option<u64> {
		self.headers.get(RETRY_AFTER)?.to_str().ok()?.parse().ok()
	}
}
