//! The plain-HTTP listener of `SOUSVIDE_HTTP_REDIRECT_PORT`: every request gets a 308 to the HTTPS
//! site, keeping its path and query, and nothing else (`src/server/http-redirect.ts`).

use axum::body::Body;
use http::{Request, Response, StatusCode, header};
use url::Url;

/// Where a plain-HTTP request should go: the HTTPS origin, keeping its path and query, normalized the
/// way `new URL(request.url)` normalizes them. `None` when the target doesn't parse.
#[must_use]
pub fn https_location(target: &str, public_origin: &Url) -> Option<String> {
	// An absolute-form target (`GET http://other/x`) keeps only its path and query, as in Bun
	let path_and_query = match target.parse::<http::Uri>() {
		Ok(uri) if uri.scheme().is_some() => uri
			.path_and_query()
			.map_or_else(|| "/".to_owned(), ToString::to_string),
		_ => target.to_owned(),
	};

	if !path_and_query.starts_with('/') {
		return None;
	}

	let url = Url::parse(&format!("http://localhost{path_and_query}")).ok()?;
	let search = match url.query() {
		Some(query) if !query.is_empty() => format!("?{query}"),
		_ => String::new(),
	};

	Some(format!(
		"{}{}{search}",
		public_origin.origin().ascii_serialization(),
		url.path()
	))
}

/// The answer to any request on the redirect listener.
#[must_use]
pub fn respond<B>(request: &Request<B>, public_origin: &Url) -> Response<Body> {
	let target = request
		.uri()
		.path_and_query()
		.map_or("/", http::uri::PathAndQuery::as_str);
	let location = https_location(target, public_origin)
		.and_then(|location| http::HeaderValue::from_str(&location).ok());

	let mut response = Response::new(Body::empty());

	if let Some(location) = location {
		*response.status_mut() = StatusCode::PERMANENT_REDIRECT;
		response.headers_mut().insert(header::LOCATION, location);
	} else {
		*response.status_mut() = StatusCode::BAD_REQUEST;
		*response.body_mut() = Body::from("Bad request.");
	}

	response
}

#[cfg(test)]
mod tests {
	use super::*;

	fn origin(text: &str) -> Url {
		Url::parse(text).unwrap_or_else(|e| panic!("{e}"))
	}

	// `describe('httpsLocation')` in `src/server/http-redirect.spec.ts`
	#[test]
	fn keeps_the_path_and_query_on_the_public_origin() {
		assert_eq!(
			https_location("/watch?v=abc", &origin("https://svid.example.com")).as_deref(),
			Some("https://svid.example.com/watch?v=abc")
		);
	}

	#[test]
	fn uses_only_the_origin_of_the_public_url() {
		assert_eq!(
			https_location("/a", &origin("https://svid.example.com:8443/base/?x#y")).as_deref(),
			Some("https://svid.example.com:8443/a")
		);
		assert_eq!(
			https_location("/", &origin("https://svid.example.com:443")).as_deref(),
			Some("https://svid.example.com/")
		);
	}

	#[test]
	fn normalizes_like_the_url_parser() {
		let public = origin("https://s.example");
		assert_eq!(
			https_location("/a/../b", &public).as_deref(),
			Some("https://s.example/b")
		);
		assert_eq!(
			https_location("/x?", &public).as_deref(),
			Some("https://s.example/x")
		);
		assert_eq!(
			https_location("http://other.example/p?q=1", &public).as_deref(),
			Some("https://s.example/p?q=1")
		);
	}

	#[test]
	fn answers_308_with_a_location() {
		let request = Request::builder()
			.uri("/watch?v=abc")
			.body(())
			.unwrap_or_else(|e| panic!("{e}"));
		let response = respond(&request, &origin("https://svid.example.com"));

		assert_eq!(response.status(), StatusCode::PERMANENT_REDIRECT);
		assert_eq!(
			response
				.headers()
				.get(header::LOCATION)
				.and_then(|v| v.to_str().ok()),
			Some("https://svid.example.com/watch?v=abc")
		);
	}
}
