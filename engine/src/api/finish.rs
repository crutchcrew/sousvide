//! What the middleware does to a route's response on its way out (`middleware.ts`'s `handle` after
//! `next()`, then `onRequest`), for API paths: the bearer challenge on a 401, the security headers,
//! gzip (`server/compression.ts`), and `no-store` on `/api/v1/auth/*`. HSTS is the listener's
//! (`server::Finish`), as for every engine response.

use std::io::Write as _;

use axum::body::Body;
use bytes::Bytes;
use flate2::Compression;
use flate2::write::GzEncoder;
use http::header::{self, HeaderMap, HeaderName, HeaderValue};
use http::{Method, Response, StatusCode};

use super::reply::Reply;
use crate::auth::identity::{bearer_challenge, is_bearer_path};
use crate::js;

/// The headers `middleware.ts` sets on every response it lets through (HSTS aside).
const SECURITY_HEADERS: [(&str, &str); 4] = [
	("referrer-policy", "same-origin"),
	(
		"permissions-policy",
		"interest-cohort=(), browsing-topics=()",
	),
	("x-content-type-options", "nosniff"),
	("cross-origin-opener-policy", "same-origin"),
];

/// The request facts the finishing steps read.
pub struct Request<'a> {
	pub method: &'a Method,
	pub path: &'a str,
	pub headers: &'a HeaderMap,
	pub signed_in: bool,
	pub invidious_api: bool,
}

/// A route's reply with the middleware's headers, compressed when the client takes gzip.
#[must_use]
pub fn route_response(reply: Reply, request: &Request<'_>) -> Response<Body> {
	let Reply {
		status,
		mut headers,
		body,
		stream,
		..
	} = reply;

	// `challengeUnauthenticated`
	if status == StatusCode::UNAUTHORIZED
		&& is_bearer_path(request.path, request.invidious_api)
		&& !headers.contains_key(header::WWW_AUTHENTICATE)
	{
		headers.insert(
			header::WWW_AUTHENTICATE,
			HeaderValue::from_static(bearer_challenge(
				request.path,
				request.headers,
				request.signed_in,
				request.invidious_api,
			)),
		);
	}

	for (name, value) in SECURITY_HEADERS {
		headers.insert(
			HeaderName::from_static(name),
			HeaderValue::from_static(value),
		);
	}

	// No API route sets a CSP or serves `/authorize_token`, `/player/proxy`, `/img` or `/avatars`,
	// so the CSP upgrade, the consent headers and CORP don't apply here.

	let body = match body {
		Some(bytes) if should_compress(request, status, &headers) => match gzip(&bytes) {
			Ok(compressed) => {
				headers.remove(header::CONTENT_LENGTH);
				headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
				vary_with_accept_encoding(&mut headers);
				Some(compressed)
			}
			Err(error) => {
				eprintln!("[engine] gzip failed: {error}");
				Some(bytes)
			}
		},
		other => other,
	};

	let body = match stream {
		Some(stream) => stream,
		None => body.map_or_else(Body::empty, Body::from),
	};
	let mut response = Response::new(body);
	*response.status_mut() = status;
	*response.headers_mut() = headers;
	on_request(response, request.path)
}

/// `onRequest`'s last step, for every API response including the middleware's early refusals:
/// `/api/v1/auth/*` is personal whoever answers.
#[must_use]
pub fn on_request(mut response: Response<Body>, path: &str) -> Response<Body> {
	if path.starts_with("/api/v1/auth/") {
		response
			.headers_mut()
			.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
	}

	response
}

/// `shouldCompress`, for the API: only `GET`, a body (not `null`), a compressible type and no
/// encoding yet. Bun's `Response.json` carries no `Content-Length`, so the 1 KiB minimum never
/// applies to a route's own JSON; a reply that sets one keeps the rule.
fn should_compress(request: &Request<'_>, status: StatusCode, headers: &HeaderMap) -> bool {
	if *request.method != Method::GET
		|| matches!(status.as_u16(), 101 | 204 | 205 | 206 | 304)
		|| headers.contains_key(header::CONTENT_ENCODING)
		|| !is_compressible(js::header(headers, "content-type").as_deref())
	{
		return false;
	}

	if let Some(length) = js::header(headers, "content-length")
		&& js::number(&length) < 1024.0
	{
		return false;
	}

	accepts_gzip(js::header(request.headers, "accept-encoding").as_deref())
}

fn is_compressible(content_type: Option<&str>) -> bool {
	let Some(content_type) = content_type else {
		return false;
	};

	let media = js::trim(content_type.split(';').next().unwrap_or("")).to_lowercase();

	media.starts_with("text/")
		|| [
			"application/json",
			"application/javascript",
			"application/xml",
			"image/svg+xml",
			"application/manifest+json",
		]
		.contains(&media.as_str())
		|| media.ends_with("+json")
		|| media.ends_with("+xml")
}

/// `acceptsGzip`: `gzip;q=0` refuses it, `*` accepts it unless gzip is listed on its own.
#[must_use]
pub fn accepts_gzip(accept_encoding: Option<&str>) -> bool {
	let Some(accept_encoding) = accept_encoding else {
		return false;
	};

	let mut qualities: Vec<(String, f64)> = Vec::new();

	for part in accept_encoding.split(',') {
		let mut pieces = part.split(';');
		let coding = js::trim(pieces.next().unwrap_or("")).to_lowercase();
		let quality = pieces.find_map(quality_of).unwrap_or(1.0);

		// `Map.set`: a later listing of the same coding wins
		qualities.retain(|(name, _)| *name != coding);
		qualities.push((coding, quality));
	}

	let get = |name: &str| {
		qualities
			.iter()
			.find(|(coding, _)| coding == name)
			.map(|(_, q)| *q)
	};

	get("gzip")
		.or_else(|| get("x-gzip"))
		.or_else(|| get("*"))
		.unwrap_or(0.0)
		> 0.0
}

/// `/^\s*q\s*=\s*(?<value>[\d.]+)\s*$/iu` and `Number(value)`.
fn quality_of(parameter: &str) -> Option<f64> {
	let rest = js::trim(parameter);
	let rest = rest.strip_prefix(['q', 'Q'])?;
	let rest = js::trim(rest).strip_prefix('=')?;
	let value = js::trim(rest);

	(!value.is_empty()
		&& value
			.bytes()
			.all(|byte| byte.is_ascii_digit() || byte == b'.'))
	.then(|| js::number(value))
}

fn vary_with_accept_encoding(headers: &mut HeaderMap) {
	let Some(vary) = js::header(headers, "vary") else {
		headers.insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));
		return;
	};

	let listed = vary
		.split(',')
		.map(|field| js::trim(field).to_lowercase())
		.any(|field| field == "*" || field == "accept-encoding");

	if !listed && let Ok(value) = HeaderValue::from_str(&format!("{vary}, Accept-Encoding")) {
		headers.insert(header::VARY, value);
	}
}

fn gzip(bytes: &[u8]) -> std::io::Result<Bytes> {
	let mut encoder = GzEncoder::new(
		Vec::with_capacity(bytes.len() / 4 + 32),
		Compression::default(),
	);
	encoder.write_all(bytes)?;
	Ok(Bytes::from(encoder.finish()?))
}

#[cfg(test)]
mod tests {
	use std::io::Read as _;

	use super::*;
	use crate::api::error::JSON_CONTENT_TYPE;

	#[test]
	fn accept_encoding_follows_the_app() {
		assert!(accepts_gzip(Some("gzip, deflate, br")));
		assert!(accepts_gzip(Some("br;q=1, GZIP;q=0.5")));
		assert!(!accepts_gzip(Some("gzip;q=0")));
		assert!(!accepts_gzip(Some("gzip;q=0, *")));
		assert!(accepts_gzip(Some("*")));
		assert!(accepts_gzip(Some("x-gzip")));
		assert!(!accepts_gzip(Some("br")));
		assert!(!accepts_gzip(None));
		// `Number('1.2.3')` is NaN, which isn't > 0
		assert!(!accepts_gzip(Some("gzip;q=1.2.3")));
		// A parameter that isn't a quality leaves the default of 1
		assert!(accepts_gzip(Some("gzip;level=9")));
	}

	fn request<'a>(method: &'a Method, headers: &'a HeaderMap) -> Request<'a> {
		Request {
			method,
			path: "/api/hidden",
			headers,
			signed_in: true,
			invidious_api: false,
		}
	}

	#[test]
	fn json_gets_the_middleware_headers_and_gzip() {
		let mut headers = HeaderMap::new();
		headers.insert(header::ACCEPT_ENCODING, HeaderValue::from_static("gzip"));
		let reply =
			Reply::json(&serde_json::json!({ "videos": [] })).unwrap_or_else(|e| panic!("{e}"));
		let response = route_response(reply, &request(&Method::GET, &headers));
		let out = response.headers();

		assert_eq!(
			out.get(header::CONTENT_ENCODING),
			Some(&HeaderValue::from_static("gzip"))
		);
		assert_eq!(
			out.get(header::VARY),
			Some(&HeaderValue::from_static("Accept-Encoding"))
		);
		assert_eq!(
			out.get(header::CONTENT_TYPE),
			Some(&HeaderValue::from_static(JSON_CONTENT_TYPE))
		);
		assert_eq!(
			out.get("x-content-type-options"),
			Some(&HeaderValue::from_static("nosniff"))
		);
	}

	#[test]
	fn gzip_round_trips() {
		let bytes = gzip(b"hello").unwrap_or_else(|e| panic!("{e}"));
		let mut text = String::new();
		flate2::read::GzDecoder::new(&bytes[..])
			.read_to_string(&mut text)
			.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(text, "hello");
	}

	#[test]
	fn writes_and_empty_replies_are_not_compressed() {
		let mut headers = HeaderMap::new();
		headers.insert(header::ACCEPT_ENCODING, HeaderValue::from_static("gzip"));
		let put = route_response(Reply::no_content(), &request(&Method::PUT, &headers));
		assert!(!put.headers().contains_key(header::CONTENT_ENCODING));
		let get = route_response(Reply::no_content(), &request(&Method::GET, &headers));
		assert!(!get.headers().contains_key(header::CONTENT_ENCODING));
	}

	#[test]
	fn a_401_on_a_bearer_path_gets_the_challenge() {
		let mut headers = HeaderMap::new();
		headers.insert(
			header::AUTHORIZATION,
			HeaderValue::from_static("Bearer nope"),
		);
		let mut req = request(&Method::GET, &headers);
		req.signed_in = false;
		let response = route_response(crate::api::HttpError::unauthenticated().into(), &req);
		assert_eq!(
			response.headers().get(header::WWW_AUTHENTICATE),
			Some(&HeaderValue::from_static(
				r#"Bearer realm="sousvide", error="invalid_token""#
			))
		);
	}
}
