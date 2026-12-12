//! The three routes: `/player/proxy/*`, `/videoplayback` and `AirPlay` segments.

use std::sync::Arc;

use axum::body::Body;
use bytes::Bytes;
use http::header::{self, HeaderMap, HeaderName, HeaderValue};
use http::request::Parts;
use http::{Method, Request, Response, StatusCode};
use http_body_util::{BodyExt as _, Limited};
use url::Url;

use super::path::{proxy_path_param, segments};
use super::relay::Relay;
use super::store::Lookup;
use super::targets::{is_media, match_target};
use super::{Keys, Outcome, Shared, json, refused, text};
use crate::auth::identity::{Resolution, bearer_token, has_legacy_session_cookie, is_bearer_path};
use crate::auth::media_url::is_video_id;
use crate::auth::signed_url::{AIRPLAY_NAMES, AirplayClaims};
use crate::auth::ticket::TICKET_HEADER;
use crate::auth::ticket_gate::{Caller, Gate};
use crate::limits::rate::rules;
use crate::limits::refusal::Refusal;
use crate::net::client_addr::{subject_group, subject_key};

/// `BODY_LIMITS.proxy`.
const BODY_LIMIT: usize = 1024 * 1024;

/// The 413 of `readBodyLimited`, as `route.public` renders an `HttpError`.
const BODY_TOO_LARGE: &str =
	r#"{"error":{"code":"BODY_TOO_LARGE","message":"Request body too large"}}"#;

/// `FORWARDED_REQUEST_HEADERS`.
const FORWARDED_REQUEST_HEADERS: [&str; 2] = ["range", "content-type"];

/// What `mediaRoute` exposes to other origins.
const EXPOSED_HEADERS: &str = "Content-Length, Content-Range, Accept-Ranges";

/// A header as the app reads it (Latin-1), back to the bytes it came from.
fn latin1(value: &str) -> Option<HeaderValue> {
	let bytes: Vec<u8> = value
		.chars()
		.map(|c| u8::try_from(u32::from(c)).ok())
		.collect::<Option<_>>()?;

	HeaderValue::from_bytes(&bytes).ok()
}

/// The first value of query parameter `name`, as `URLSearchParams.get` reads it.
fn query_param(query: Option<&str>, name: &str) -> Option<String> {
	url::form_urlencoded::parse(query?.as_bytes())
		.find(|(key, _)| key == name)
		.map(|(_, value)| value.into_owned())
}

/// `URL.host`: the host, with the port when it isn't the scheme's default.
fn url_host(url: &Url) -> String {
	let host = url.host_str().unwrap_or("");

	match url.port() {
		Some(port) => format!("{host}:{port}"),
		None => host.to_owned(),
	}
}

/// Whether `foreignPairCodeRedirect` might answer: a cross-site navigation carrying a `next`
/// parameter (the app checks whether it carries a pairing code).
fn pair_code_edge(parts: &Parts) -> bool {
	matches!(parts.method, Method::GET | Method::HEAD)
		&& crate::js::header(&parts.headers, "sec-fetch-site").as_deref() == Some("cross-site")
		&& query_param(parts.uri.query(), "next").is_some()
}

impl Shared {
	/// `siteOrigin`: the public origin, else the request's own.
	fn site_origin(&self, parts: &Parts, proto: &str) -> Option<String> {
		if let Some(origin) = &self.config.public_origin {
			return Some(origin.clone());
		}

		let host = crate::js::header(&parts.headers, "host").or_else(|| {
			parts
				.uri
				.authority()
				.map(|authority| authority.as_str().to_owned())
		})?;

		Some(format!("{proto}://{host}"))
	}

	/// `checkCsrf` for a request that isn't exempt: whether it passes. A failure is the app's to
	/// answer, so the caller forwards it.
	pub(super) fn csrf_passes(&self, parts: &Parts, proto: &str) -> bool {
		if matches!(parts.method, Method::GET | Method::HEAD | Method::OPTIONS) {
			return true;
		}

		// `bearerCsrfExempt`: a bearer header on a bearer path (the token-free paths are elsewhere)
		if is_bearer_path(parts.uri.path(), self.config.invidious_api)
			&& bearer_token(crate::js::header(&parts.headers, "authorization").as_deref()).is_some()
		{
			return true;
		}

		if let Some(origin) = crate::js::header(&parts.headers, "origin") {
			return self.site_origin(parts, proto).as_deref() == Some(origin.as_str());
		}

		matches!(
			crate::js::header(&parts.headers, "sec-fetch-site").as_deref(),
			Some("same-origin" | "none")
		)
	}

	/// Who the request names, or `None` when Bun must decide (a refresh, Basic credentials, the
	/// legacy cookie, or a database the engine can't read).
	pub(super) async fn identity(&self, keys: &Keys, parts: &Parts) -> Option<Option<String>> {
		if has_legacy_session_cookie(&parts.headers) {
			return None;
		}

		let path = parts.uri.path();
		let now = crate::unix_ms();
		let lookup = Lookup::cached(&self.store);
		let mut resolution = keys.resolver.resolve(path, &parts.headers, &lookup, now);

		if lookup.missed() {
			let resolver = Arc::clone(&keys.resolver);
			let store = Arc::clone(&self.store);
			let path = path.to_owned();
			let headers = parts.headers.clone();

			resolution = tokio::task::spawn_blocking(move || {
				let lookup = Lookup::database(&store);
				let resolution = resolver.resolve(&path, &headers, &lookup, now);

				(!lookup.failed()).then_some(resolution)
			})
			.await
			.ok()
			.flatten()?;
		}

		match resolution {
			Resolution::SignedIn(identity) => Some(Some(identity.user.id)),
			Resolution::Anonymous { .. } => Some(None),
			Resolution::Defer(_) => None,
		}
	}

	/// `GET|HEAD|POST /player/proxy/[...path]`.
	pub(super) async fn player_proxy(
		self: &Arc<Self>,
		request: Request<Body>,
		client_ip: &str,
		proto: &str,
	) -> Outcome {
		let (parts, body) = request.into_parts();
		let forward = |parts: Parts, body: Body| Outcome::Forward(Request::from_parts(parts, body));

		if !matches!(parts.method, Method::GET | Method::HEAD | Method::POST)
			|| pair_code_edge(&parts)
			|| !self.csrf_passes(&parts, proto)
		{
			return forward(parts, body);
		}

		let Some(path) = proxy_path_param(parts.uri.path()) else {
			return forward(parts, body);
		};

		let Some(keys) = self.keys() else {
			return forward(parts, body);
		};

		let Some(user_id) = self.identity(&keys, &parts).await else {
			return forward(parts, body);
		};

		// A private instance's anonymous visitor is refused by the middleware, before any limit
		if !self.config.public_mode && user_id.is_none() {
			return forward(parts, body);
		}

		let response = self
			.proxy_route(&keys, &parts, body, path, user_id.as_deref(), client_ip)
			.await;

		Outcome::Response(self.finish(
			response,
			parts.uri.path(),
			user_id.is_some(),
			&parts.headers,
		))
	}

	async fn proxy_route(
		self: &Arc<Self>,
		keys: &Keys,
		parts: &Parts,
		body: Body,
		path: String,
		user_id: Option<&str>,
		client_ip: &str,
	) -> Response<Body> {
		let now = crate::unix_ms();
		let ticket = crate::js::header(&parts.headers, TICKET_HEADER);
		let gate = Gate {
			public_mode: self.config.public_mode,
			limiter: &self.limiter,
			tickets: &keys.tickets,
			log: &self.limit_log,
		};
		let caller = Caller {
			user_id,
			client_ip,
			ticket: ticket.as_deref(),
		};

		if let Some(refusal) = gate.proxy_gate(&caller, now) {
			return refused(refusal);
		}

		let subject = subject_key(user_id, client_ip);
		let host = query_param(parts.uri.query(), "__host");
		let target = host
			.as_deref()
			.filter(|host| !host.is_empty())
			.and_then(|host| Url::parse(&format!("https://{host}/{path}")).ok());

		let (Some(host), Some(mut target)) = (host, target) else {
			return text(StatusCode::BAD_REQUEST, "host not allowed");
		};

		let rule = if url_host(&target) == host {
			match_target(&target)
		} else {
			None
		};

		let Some(rule) = rule else {
			return text(StatusCode::NOT_FOUND, "not found");
		};

		if parts.method == Method::POST && !rule.post() {
			let mut response = text(StatusCode::METHOD_NOT_ALLOWED, "method not allowed");
			response
				.headers_mut()
				.insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
			return response;
		}

		let pairs: Vec<(String, String)> = parts.uri.query().map_or_else(Vec::new, |query| {
			url::form_urlencoded::parse(query.as_bytes())
				.filter(|(key, _)| key != "__host")
				.map(|(key, value)| (key.into_owned(), value.into_owned()))
				.collect()
		});

		if !pairs.is_empty() {
			target.query_pairs_mut().extend_pairs(pairs);
		}

		let mut headers = HeaderMap::new();

		for name in FORWARDED_REQUEST_HEADERS {
			if let Some(value) = crate::js::header(&parts.headers, name)
				.filter(|value| !value.is_empty())
				.and_then(|value| latin1(&value))
			{
				headers.insert(HeaderName::from_static(name), value);
			}
		}

		if target
			.host_str()
			.is_some_and(|host| host.ends_with("youtube.com"))
		{
			headers.insert(
				header::ORIGIN,
				HeaderValue::from_static("https://www.youtube.com"),
			);
			headers.insert(
				header::REFERER,
				HeaderValue::from_static("https://www.youtube.com/"),
			);
		}

		let body = if parts.method == Method::POST {
			match read_limited(&parts.headers, body).await {
				Ok(bytes) => bytes,
				Err(response) => return response,
			}
		} else {
			drop(body);
			Bytes::new()
		};

		let slot = match self
			.quota
			.stream_slot(&subject, is_media(&target), &self.limit_log, now)
		{
			Ok(slot) => slot,
			Err(refusal) => return refused(refusal),
		};

		self.relay(Relay {
			method: parts.method.clone(),
			target,
			headers,
			body,
			slot,
			subject,
			media_only: false,
			content_type: None,
		})
		.await
	}

	/// `GET|HEAD /videoplayback`: a signed googlevideo URL. Identity plays no part (the signature
	/// names the user), so the engine doesn't resolve one.
	pub(super) async fn videoplayback(
		self: &Arc<Self>,
		request: Request<Body>,
		client_ip: &str,
	) -> Outcome {
		let (parts, body) = request.into_parts();
		drop(body);
		let forward = |parts: Parts| Outcome::Forward(Request::from_parts(parts, Body::empty()));

		if !matches!(parts.method, Method::GET | Method::HEAD) || pair_code_edge(&parts) {
			return forward(parts);
		}

		let Some(keys) = self.keys() else {
			return forward(parts);
		};

		// HTTP/2 (and absolute-form) request URIs carry a scheme and authority: sign over the path alone
		let path = parts
			.uri
			.path_and_query()
			.map_or("/", http::uri::PathAndQuery::as_str);
		let Some(url) = Url::parse(&format!("http://engine{path}")).ok() else {
			return forward(parts);
		};

		let now = crate::unix_ms();
		let now_s = i64::try_from(now / 1000).unwrap_or(i64::MAX);

		// Bad signatures (401) and targets (404) are the app's to answer: no limit applies before them
		let Some(verified) = keys
			.media_urls
			.verify_videoplayback(&url, now_s)
			.filter(|verified| {
				match_target(&verified.upstream).is_some() && is_media(&verified.upstream)
			})
		else {
			return forward(parts);
		};

		let user_id = verified.user_id.as_deref();
		let subject = subject_key(user_id, client_ip);
		let group = subject_group(user_id, client_ip);
		let retry_after = self.limiter.check(
			&[(&format!("{subject}:proxy"), rules::PROXY_REQUESTS, &group)],
			now,
		);

		let response = if let Some(retry_after) = retry_after {
			refused(Refusal::too_many_requests(retry_after))
		} else {
			match self.quota.stream_slot(&subject, true, &self.limit_log, now) {
				Err(refusal) => refused(refusal),
				Ok(slot) => {
					let mut headers = HeaderMap::new();

					if let Some(range) =
						crate::js::header(&parts.headers, "range").and_then(|value| latin1(&value))
					{
						headers.insert(header::RANGE, range);
					}

					self.relay(Relay {
						method: parts.method.clone(),
						target: verified.upstream,
						headers,
						body: Bytes::new(),
						slot,
						subject,
						media_only: true,
						content_type: None,
					})
					.await
				}
			}
		};

		let mut response = response;
		let headers = response.headers_mut();
		headers.insert(
			header::ACCESS_CONTROL_ALLOW_ORIGIN,
			HeaderValue::from_static("*"),
		);
		headers.insert(
			header::ACCESS_CONTROL_EXPOSE_HEADERS,
			HeaderValue::from_static(EXPOSED_HEADERS),
		);

		// `mediaRoute` cancels a HEAD's body, which ends the stream and frees its slot
		if parts.method == Method::HEAD {
			*response.body_mut() = Body::empty();
		}

		Outcome::Response(self.finish(response, parts.uri.path(), false, &parts.headers))
	}

	/// `GET|HEAD /player/<id>/airplay/<exp>/<sig>/seg.*`: a signed segment for an `AirPlay`
	/// receiver. Playlists are rewritten by the app, so they and every refusal before the limits go
	/// to Bun.
	pub(super) async fn airplay(
		self: &Arc<Self>,
		request: Request<Body>,
		client_ip: &str,
	) -> Outcome {
		let (parts, body) = request.into_parts();
		drop(body);
		let forward = |parts: Parts| Outcome::Forward(Request::from_parts(parts, Body::empty()));

		if !matches!(parts.method, Method::GET | Method::HEAD) || pair_code_edge(&parts) {
			return forward(parts);
		}

		let Some(claims) = airplay_claims(&parts) else {
			return forward(parts);
		};

		let Some(keys) = self.keys() else {
			return forward(parts);
		};

		let now = crate::unix_ms();
		let Some(signature) = parts.uri.path().rsplit('/').nth(1) else {
			return forward(parts);
		};

		let target = Url::parse(&claims.upstream)
			.ok()
			.filter(|target| match_target(target).is_some() && is_media(target));

		let Some(target) = target.filter(|_| keys.airplay.verify(&claims, signature, now)) else {
			return forward(parts);
		};

		let subject = subject_key(None, client_ip);
		let group = subject_group(None, client_ip);

		if let Some(retry_after) = self.limiter.check(
			&[(
				&format!("{subject}:airplay"),
				rules::AIRPLAY_REQUESTS,
				&group,
			)],
			now,
		) {
			self.limit_log
				.record("airplay-requests", &subject, retry_after, now);

			let response = refused(Refusal::too_many_requests(retry_after));
			return Outcome::Response(self.finish(
				response,
				parts.uri.path(),
				false,
				&parts.headers,
			));
		}

		let response = match self.quota.stream_slot(&subject, true, &self.limit_log, now) {
			Err(refusal) => refused(refusal),
			Ok(slot) => {
				let mut headers = HeaderMap::new();

				if let Some(range) =
					crate::js::header(&parts.headers, "range").and_then(|value| latin1(&value))
				{
					headers.insert(header::RANGE, range);
				}

				self.relay(Relay {
					method: parts.method.clone(),
					target,
					headers,
					body: Bytes::new(),
					slot,
					subject,
					media_only: true,
					content_type: segment_content_type(&claims.name),
				})
				.await
			}
		};

		Outcome::Response(self.finish(response, parts.uri.path(), false, &parts.headers))
	}
}

/// `segmentContentType`.
fn segment_content_type(name: &str) -> Option<&'static str> {
	match name {
		"seg.ts" => Some("video/mp2t"),
		"seg.mp4" => Some("video/mp4"),
		"seg.m4s" => Some("video/iso.segment"),
		_ => None,
	}
}

/// The claims of a well-formed segment URL whose raw path reads as the app decodes it, or `None`
/// for anything the app should judge.
fn airplay_claims(parts: &Parts) -> Option<AirplayClaims> {
	let raw = parts.uri.path();

	if raw.contains('%') || raw.ends_with('/') {
		return None;
	}

	let parts_of = segments(raw, 6)?;
	let [player, video_id, airplay, exp, signature, name] = parts_of.as_slice() else {
		return None;
	};

	let exp_valid = (1..=12).contains(&exp.len()) && exp.bytes().all(|byte| byte.is_ascii_digit());
	let signature_valid = signature.len() == 43
		&& signature
			.bytes()
			.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-');

	if player != "player"
		|| airplay != "airplay"
		|| !is_video_id(video_id)
		|| !exp_valid
		|| !signature_valid
		|| !name.starts_with("seg.")
		|| !AIRPLAY_NAMES.contains(&name.as_str())
	{
		return None;
	}

	let upstream = query_param(parts.uri.query(), "u")?;
	Url::parse(&upstream).ok()?;

	Some(AirplayClaims {
		video_id: video_id.clone(),
		exp: exp.parse().ok()?,
		name: name.clone(),
		upstream,
	})
}

/// `readBodyLimited(request, BODY_LIMITS.proxy)`: the body, or the 413 past the limit.
async fn read_limited(headers: &HeaderMap, body: Body) -> Result<Bytes, Response<Body>> {
	let declared =
		crate::js::header(headers, "content-length").map_or(0.0, |value| crate::js::number(&value));

	#[expect(
		clippy::cast_precision_loss,
		reason = "the limit is a small power of two, exact as a double"
	)]
	if declared > BODY_LIMIT as f64 {
		return Err(json(StatusCode::PAYLOAD_TOO_LARGE, BODY_TOO_LARGE));
	}

	match Limited::new(body, BODY_LIMIT).collect().await {
		Ok(collected) => Ok(collected.to_bytes()),
		Err(error) if error.is::<http_body_util::LengthLimitError>() => {
			Err(json(StatusCode::PAYLOAD_TOO_LARGE, BODY_TOO_LARGE))
		}
		// The client went away mid-body; the app answers a stream error with a 500
		Err(_) => Err(super::relay::empty(StatusCode::INTERNAL_SERVER_ERROR)),
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn parts(uri: &str, headers: &[(&str, &str)]) -> Parts {
		let mut request = Request::builder().uri(uri);

		for (name, value) in headers {
			request = request.header(*name, *value);
		}

		request
			.body(())
			.unwrap_or_else(|e| panic!("{e}"))
			.into_parts()
			.0
	}

	const SIG: &str = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";

	#[test]
	fn airplay_claims_take_well_formed_segment_paths_only() {
		let good = format!(
			"/player/dQw4w9WgXcQ/airplay/1700000000/{SIG}/seg.ts?u=https%3A%2F%2Fr1.googlevideo.com%2Fvideoplayback"
		);
		let claims = airplay_claims(&parts(&good, &[])).unwrap_or_else(|| panic!("claims"));

		assert_eq!(claims.video_id, "dQw4w9WgXcQ");
		assert_eq!(claims.exp, 1_700_000_000);
		assert_eq!(claims.name, "seg.ts");
		assert_eq!(claims.upstream, "https://r1.googlevideo.com/videoplayback");

		for bad in [
			format!("/player/dQw4w9WgXcQ/airplay/1700000000/{SIG}/media.m3u8?u=https%3A%2F%2Fa"),
			format!("/player/dQw4w9WgXcQ/airplay/1700000000/{SIG}/seg.ts/?u=https%3A%2F%2Fa"),
			format!("/player/dQw4w9WgXcQ/airplay/1700000000/{SIG}/seg.ts"),
			format!("/player/dQw4w9WgXcQ/airplay/1700000000/{SIG}/seg.ts?u=nope"),
			format!("/player/dQw4w9WgXc/airplay/1700000000/{SIG}/seg.ts?u=https%3A%2F%2Fa"),
			format!("/player/dQw4w9WgXcQ/airplay/1700000000000/{SIG}/seg.ts?u=https%3A%2F%2Fa"),
			format!("/player/dQw4w9WgXcQ/airplay/1700000000/{SIG}x/seg.ts?u=https%3A%2F%2Fa"),
			format!("/player/dQw4w9WgXcQ/airplay/17%300/{SIG}/seg.ts?u=https%3A%2F%2Fa"),
			format!("/player/dQw4w9WgXcQ/airplay/1700000000/{SIG}/seg.exe?u=https%3A%2F%2Fa"),
		] {
			assert!(airplay_claims(&parts(&bad, &[])).is_none(), "{bad}");
		}
	}

	#[test]
	fn query_params_read_like_url_search_params() {
		assert_eq!(
			query_param(Some("a=1&__host=x%2Ey&__host=z"), "__host").as_deref(),
			Some("x.y")
		);
		assert_eq!(query_param(Some("a=b+c"), "a").as_deref(), Some("b c"));
		assert_eq!(query_param(None, "a"), None);
	}

	#[test]
	fn url_host_keeps_non_default_ports() {
		let url = |text: &str| Url::parse(text).unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(
			url_host(&url("https://a.googlevideo.com/x")),
			"a.googlevideo.com"
		);
		assert_eq!(
			url_host(&url("https://a.googlevideo.com:443/x")),
			"a.googlevideo.com"
		);
		assert_eq!(
			url_host(&url("https://a.googlevideo.com:8443/x")),
			"a.googlevideo.com:8443"
		);
	}

	#[test]
	fn latin1_round_trips_header_bytes() {
		assert_eq!(
			latin1("bytes=0-"),
			Some(HeaderValue::from_static("bytes=0-"))
		);
		assert_eq!(
			latin1("\u{e9}").map(|value| value.as_bytes().to_vec()),
			Some(vec![0xe9])
		);
		assert_eq!(latin1("\u{100}"), None);
	}

	#[test]
	fn pair_code_edge_needs_a_cross_site_navigation_with_next() {
		assert!(pair_code_edge(&parts(
			"/videoplayback?next=x",
			&[("sec-fetch-site", "cross-site")]
		)));
		assert!(!pair_code_edge(&parts(
			"/videoplayback?next=x",
			&[("sec-fetch-site", "same-site")]
		)));
		assert!(!pair_code_edge(&parts(
			"/videoplayback?a=x",
			&[("sec-fetch-site", "cross-site")]
		)));
	}
}
