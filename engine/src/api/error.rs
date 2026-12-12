//! `HttpError` and the JSON error envelope, as `server/http.ts`'s `mapErrors` renders them.
//!
//! Every API error is `{"error":{"code":"…","message":"…"}}` with `Content-Type:
//! application/json;charset=utf-8` (what Bun's `Response.json` sets). A handler returns
//! `Err(HttpError::new(…))` where the TS route throws `new HttpError(…)`; anything else that fails
//! (a database error, a bug) becomes the app's 500 `INTERNAL_ERROR`, logged on stderr as
//! `[route] …` the way `invariant.error('[route]', error)` logs it, and never shown to the client.

use std::borrow::Cow;
use std::fmt;

use axum::body::Body;
use http::header::{self, HeaderValue};
use http::{Response, StatusCode};

use crate::db::DbError;

/// The `Content-Type` of `Response.json` in Bun.
pub const JSON_CONTENT_TYPE: &str = "application/json;charset=utf-8";

/// An error a route answers with: its status, a machine-readable code and a message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpError {
	pub status: StatusCode,
	pub code: Cow<'static, str>,
	pub message: Cow<'static, str>,
	/// `Retry-After` seconds, for the errors that carry one (429, 503).
	pub retry_after: Option<u64>,
}

impl HttpError {
	/// `new HttpError(status, code, message)`.
	#[must_use]
	pub fn new(
		status: StatusCode,
		code: impl Into<Cow<'static, str>>,
		message: impl Into<Cow<'static, str>>,
	) -> Self {
		Self {
			status,
			code: code.into(),
			message: message.into(),
			retry_after: None,
		}
	}

	/// `route.authorized`'s 401: no user.
	#[must_use]
	pub fn unauthenticated() -> Self {
		Self::new(
			StatusCode::UNAUTHORIZED,
			"UNAUTHENTICATED",
			"Sign in to continue",
		)
	}

	/// `route.authorized('admin', …)`'s 403.
	#[must_use]
	pub fn forbidden() -> Self {
		Self::new(
			StatusCode::FORBIDDEN,
			"FORBIDDEN",
			"You do not have access to this",
		)
	}

	/// The API's JSON 404 (`routeOrApiNotFound`).
	#[must_use]
	pub fn not_found() -> Self {
		Self::new(StatusCode::NOT_FOUND, "NOT_FOUND", "Not found")
	}

	/// `readCapped`'s 413.
	#[must_use]
	pub fn body_too_large() -> Self {
		Self::new(
			StatusCode::PAYLOAD_TOO_LARGE,
			"BODY_TOO_LARGE",
			"Request body too large",
		)
	}

	/// `tooManyRequests(retryAfter)`.
	#[must_use]
	pub fn rate_limited(retry_after: u64) -> Self {
		Self {
			retry_after: Some(retry_after),
			..Self::new(
				StatusCode::TOO_MANY_REQUESTS,
				"RATE_LIMITED",
				"Too many requests. Try again later",
			)
		}
	}

	/// The 503 when Bun may have spent a request's limit without answering: neither the engine nor
	/// Bun may answer it, as either would count it again.
	#[must_use]
	pub fn busy() -> Self {
		Self {
			retry_after: Some(5),
			..Self::new(
				StatusCode::SERVICE_UNAVAILABLE,
				"UNAVAILABLE",
				"The server is busy. Try again later",
			)
		}
	}

	/// Whether this is [`busy`](Self::busy): a handler that hands the request to Bun when a spend
	/// fails must answer this one instead.
	#[must_use]
	pub fn is_busy(&self) -> bool {
		self.status == StatusCode::SERVICE_UNAVAILABLE && self.code == "UNAVAILABLE"
	}

	/// The 500 for anything a route didn't throw on purpose. Logs `error` (the client never sees it).
	#[must_use]
	pub fn internal(error: impl fmt::Display) -> Self {
		eprintln!("[route] {error}");
		Self::new(
			StatusCode::INTERNAL_SERVER_ERROR,
			"INTERNAL_ERROR",
			"An unexpected error occurred",
		)
	}

	/// The JSON body: `{"error":{"code":…,"message":…}}`, escaped as `JSON.stringify` escapes.
	#[must_use]
	pub fn body(&self) -> String {
		error_body(&self.code, &self.message)
	}

	/// The response `mapErrors` builds for this error.
	#[must_use]
	pub fn into_response(self) -> Response<Body> {
		let mut response = Response::new(Body::from(self.body()));
		*response.status_mut() = self.status;
		response.headers_mut().insert(
			header::CONTENT_TYPE,
			HeaderValue::from_static(JSON_CONTENT_TYPE),
		);

		if let Some(seconds) = self.retry_after {
			response
				.headers_mut()
				.insert(header::RETRY_AFTER, HeaderValue::from(seconds));
		}

		response
	}
}

impl fmt::Display for HttpError {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		write!(
			f,
			"{} {}: {}",
			self.status.as_u16(),
			self.code,
			self.message
		)
	}
}

impl std::error::Error for HttpError {}

/// A database error inside a handler is a bug or an outage: the app's 500.
impl From<DbError> for HttpError {
	fn from(error: DbError) -> Self {
		Self::internal(error)
	}
}

impl From<rusqlite::Error> for HttpError {
	fn from(error: rusqlite::Error) -> Self {
		Self::internal(error)
	}
}

/// `{"error":{"code":…,"message":…}}` (`ErrorBody`).
#[must_use]
pub fn error_body(code: &str, message: &str) -> String {
	format!(
		r#"{{"error":{{"code":{},"message":{}}}}}"#,
		super::json::string(code),
		super::json::string(message)
	)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn renders_the_error_envelope() {
		assert_eq!(
			HttpError::unauthenticated().body(),
			r#"{"error":{"code":"UNAUTHENTICATED","message":"Sign in to continue"}}"#
		);
		assert_eq!(
			error_body("X", "a \"quoted\"\nline"),
			r#"{"error":{"code":"X","message":"a \"quoted\"\nline"}}"#
		);
	}

	#[test]
	fn a_rate_limit_carries_retry_after() {
		let response = HttpError::rate_limited(7).into_response();
		assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
		assert_eq!(
			response.headers().get(header::RETRY_AFTER),
			Some(&HeaderValue::from(7))
		);
		assert_eq!(
			response.headers().get(header::CONTENT_TYPE),
			Some(&HeaderValue::from_static(JSON_CONTENT_TYPE))
		);
	}
}
