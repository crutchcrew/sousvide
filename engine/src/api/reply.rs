//! What a handler answers: [`Reply`], the engine's form of the `Response` a TS route returns, plus
//! the caches Bun must drop once the write it made is committed.

use bytes::Bytes;
use http::StatusCode;
use http::header::{self, HeaderMap, HeaderName, HeaderValue};
use serde::Serialize;

use super::error::{HttpError, JSON_CONTENT_TYPE};
use super::invalidate::Invalidation;

/// A route's answer before the middleware's headers.
#[derive(Debug)]
pub struct Reply {
	pub status: StatusCode,
	pub headers: HeaderMap,
	/// `None` is `new Response(null)` (no body at all), which the compression rules tell apart from
	/// an empty body.
	pub body: Option<Bytes>,
	/// Sent to Bun after the handler, before the response leaves (see [`Invalidation`]).
	pub invalidations: Vec<Invalidation>,
	/// The request, for Bun to answer instead ([`crate::api::Call::forward`]).
	pub(crate) forward: Option<http::Request<axum::body::Body>>,
	/// A body sent as it is produced, in place of `body` ([`Reply::stream`]); never compressed.
	pub(crate) stream: Option<axum::body::Body>,
}

impl Reply {
	/// `Response.json(value)`: 200 and `application/json;charset=utf-8`.
	pub fn json<T: Serialize + ?Sized>(value: &T) -> Result<Self, HttpError> {
		Self::json_status(StatusCode::OK, value)
	}

	/// `Response.json(value, { status })`.
	pub fn json_status<T: Serialize + ?Sized>(
		status: StatusCode,
		value: &T,
	) -> Result<Self, HttpError> {
		let body = serde_json::to_vec(value).map_err(HttpError::internal)?;
		let mut headers = HeaderMap::new();
		headers.insert(
			header::CONTENT_TYPE,
			HeaderValue::from_static(JSON_CONTENT_TYPE),
		);

		Ok(Self {
			status,
			headers,
			body: Some(Bytes::from(body)),
			invalidations: Vec::new(),
			forward: None,
			stream: None,
		})
	}

	/// A response whose body is sent as `body` produces it (`new Response(readableStream)`), such
	/// as newline-delimited JSON events. It is never compressed.
	#[must_use]
	pub fn stream(status: StatusCode, headers: HeaderMap, body: axum::body::Body) -> Self {
		Self {
			status,
			headers,
			body: None,
			invalidations: Vec::new(),
			forward: None,
			stream: Some(body),
		}
	}

	/// `noContent()`: 204 without a body.
	#[must_use]
	pub fn no_content() -> Self {
		Self {
			status: StatusCode::NO_CONTENT,
			headers: HeaderMap::new(),
			body: None,
			invalidations: Vec::new(),
			forward: None,
			stream: None,
		}
	}

	/// Bun answers `request` instead.
	pub(crate) fn forwarded(request: http::Request<axum::body::Body>) -> Self {
		Self {
			forward: Some(request),
			..Self::no_content()
		}
	}

	/// Sets a header (replacing one of the same name), as `headers.set` does.
	#[must_use]
	pub fn header(mut self, name: HeaderName, value: HeaderValue) -> Self {
		self.headers.insert(name, value);
		self
	}

	/// Asks Bun to drop what `invalidation` names once this reply is ready to leave.
	#[must_use]
	pub fn invalidate(mut self, invalidation: Invalidation) -> Self {
		self.invalidations.push(invalidation);
		self
	}
}

impl From<HttpError> for Reply {
	fn from(error: HttpError) -> Self {
		let mut headers = HeaderMap::new();
		headers.insert(
			header::CONTENT_TYPE,
			HeaderValue::from_static(JSON_CONTENT_TYPE),
		);

		if let Some(seconds) = error.retry_after {
			headers.insert(header::RETRY_AFTER, HeaderValue::from(seconds));
		}

		Self {
			status: error.status,
			headers,
			body: Some(Bytes::from(error.body())),
			invalidations: Vec::new(),
			forward: None,
			stream: None,
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn json_replies_carry_bun_s_content_type() {
		let reply = Reply::json(&serde_json::json!({ "a": 1 })).unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(reply.status, StatusCode::OK);
		assert_eq!(reply.body.as_deref(), Some(&br#"{"a":1}"#[..]));
		assert_eq!(
			reply.headers.get(header::CONTENT_TYPE),
			Some(&HeaderValue::from_static(JSON_CONTENT_TYPE))
		);
		assert!(Reply::no_content().body.is_none());
	}
}
