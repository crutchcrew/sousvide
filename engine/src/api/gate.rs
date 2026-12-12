//! The middleware's checks that run before an API route (`middleware.ts`'s `handle`), in its order:
//!
//! 1. **CSRF** ([`csrf_failure`]), skipped for the exemptions ([`csrf_exempt`]): an Invidious
//!    client's own credentials, a bearer token on a bearer path, and the token-free auth `POST`s
//!    from native clients. A failure is a 403 `CSRF` answered before anything else, without the
//!    security headers (the middleware returns it before it adds them).
//! 2. **Identity** (in [`super::identity`]).
//! 3. **The anonymous gate** ([`anonymous_gate`]): a private instance answers an anonymous API
//!    request 401 (or 403 on the Invidious API) unless its path is open; a public instance counts
//!    an anonymous request to a route that may reach YouTube against the anonymous budget, which
//!    Bun owns, so the engine hands those to Bun.
//!
//! The functions take plain inputs (method, path, headers), so each is tested against the TS rules
//! on its own.

use axum::body::Body;
use http::header::{self, HeaderMap, HeaderValue};
use http::{Method, Response, StatusCode, Uri};

use super::error::{JSON_CONTENT_TYPE, error_body};
use crate::auth::identity::{
	basic_credentials_present, bearer_challenge, bearer_token, invidious_bearer_token,
	is_bearer_path, sid_cookie,
};
use crate::js;

/// `siteOrigin`: `SOUSVIDE_PUBLIC_ORIGIN`'s origin, else the scheme the client used and its `Host`
/// (`:authority` for HTTP/2). `None` without either, which no `Origin` header can match.
#[must_use]
pub fn site_origin(
	public_origin: Option<&str>,
	headers: &HeaderMap,
	uri: &Uri,
	proto: &str,
) -> Option<String> {
	if let Some(origin) = public_origin {
		return Some(origin.to_owned());
	}

	let host = js::header(headers, "host").or_else(|| {
		uri.authority()
			.map(|authority| authority.as_str().to_owned())
	})?;

	Some(format!("{proto}://{host}"))
}

/// `checkCsrf`: the 403 message for a request that fails the same-origin check, `None` when it
/// passes.
#[must_use]
pub fn csrf_failure(
	method: &Method,
	headers: &HeaderMap,
	site_origin: Option<&str>,
) -> Option<&'static str> {
	if matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) {
		return None;
	}

	if let Some(origin) = js::header(headers, "origin") {
		return (Some(origin.as_str()) != site_origin).then_some("Cross-origin request rejected");
	}

	match js::header(headers, "sec-fetch-site").as_deref() {
		Some("same-origin" | "none") => None,
		Some(_) => Some("Cross-site request rejected"),
		None => Some("Unable to verify request origin"),
	}
}

/// The paths a native client calls before it holds a token (`TOKEN_FREE_PATHS`).
pub const TOKEN_FREE_PATHS: [&str; 5] = [
	"/api/auth/sessions",
	"/api/auth/refresh",
	"/api/auth/register",
	"/api/auth/pairings",
	"/api/auth/pairings/token",
];

/// Whether the middleware skips the CSRF check: `config.invidiousApi && csrfExempt(…)` or
/// `bearerCsrfExempt(…)`.
#[must_use]
pub fn csrf_exempt(method: &Method, path: &str, headers: &HeaderMap, invidious_api: bool) -> bool {
	(invidious_api && invidious_csrf_exempt(path, headers))
		|| bearer_csrf_exempt(method, path, headers, invidious_api)
}

/// `csrfExempt` (`server/auth/invidious/csrf-exempt.ts`): an Invidious client's own credentials.
fn invidious_csrf_exempt(path: &str, headers: &HeaderMap) -> bool {
	let api = path.starts_with("/api/v1/");
	let authorization = js::header(headers, "authorization").unwrap_or_default();

	if api && invidious_bearer_token(&authorization).is_some() {
		return true;
	}

	if headers.contains_key(header::ORIGIN) || headers.contains_key("sec-fetch-site") {
		return false;
	}

	path == "/login"
		|| (api
			&& (sid_cookie(&js::header(headers, "cookie").unwrap_or_default()).is_some()
				|| basic_credentials_present(&authorization)))
}

/// `bearerCsrfExempt` (`server/auth/bearer.ts`).
fn bearer_csrf_exempt(
	method: &Method,
	path: &str,
	headers: &HeaderMap,
	invidious_api: bool,
) -> bool {
	if is_bearer_path(path, invidious_api)
		&& bearer_token(js::header(headers, "authorization").as_deref()).is_some()
	{
		return true;
	}

	*method == Method::POST
		&& TOKEN_FREE_PATHS.contains(&path)
		&& !headers.contains_key(header::ORIGIN)
		&& !headers.contains_key("sec-fetch-site")
}

/// The 403 `checkCsrf` answers.
#[must_use]
pub fn csrf_response(message: &str) -> Response<Body> {
	json_response(StatusCode::FORBIDDEN, error_body("CSRF", message))
}

/// What the anonymous gate decides for a request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Gate {
	/// Go on to the route.
	Pass,
	/// The middleware's refusal, answered as is.
	Refuse(Refusal),
	/// Bun must answer: the request draws on the anonymous budget, which Bun owns.
	Forward,
}

/// A refusal of the anonymous gate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
	/// `apiUnauthenticated`: 401 with the bearer challenge, `no-store`.
	Unauthenticated,
	/// The Invidious API's 403 on a private instance (`Request must be authenticated` under
	/// `/api/v1/auth/`, else `Sign in required`).
	InvidiousSignIn,
}

/// The instance settings the gate reads.
#[derive(Debug, Clone, Copy)]
pub struct Instance {
	/// `SOUSVIDE_ACCESS=public`.
	pub public_mode: bool,
	/// `SOUSVIDE_ENABLE_INVIDIOUS_API=on`.
	pub invidious_api: bool,
}

/// `anonymousGate` for an API path (`requestDenial` and `anonymousBudgetDenial`): what happens to a
/// request with no signed-in user. Signed-in requests always pass.
#[must_use]
pub fn anonymous_gate(method: &Method, path: &str, signed_in: bool, instance: Instance) -> Gate {
	if signed_in {
		return Gate::Pass;
	}

	if !instance.public_mode {
		if is_invidious_api(path) {
			// The router never serves `/api/v1` while the Invidious API is off: Bun answers its 404
			if *method == Method::OPTIONS || is_open_api_path(path) {
				return Gate::Pass;
			}

			return Gate::Refuse(Refusal::InvidiousSignIn);
		}

		if *method == Method::OPTIONS && is_dash_manifest_root(path) {
			return Gate::Pass;
		}

		return if is_open_api_path(path) {
			Gate::Pass
		} else {
			Gate::Refuse(Refusal::Unauthenticated)
		};
	}

	if draws_on_anonymous_budget(path) {
		return Gate::Forward;
	}

	Gate::Pass
}

/// The response for a refusal of [`anonymous_gate`].
#[must_use]
pub fn refusal_response(
	refusal: Refusal,
	path: &str,
	headers: &HeaderMap,
	invidious_api: bool,
) -> Response<Body> {
	match refusal {
		Refusal::Unauthenticated => {
			let mut response = json_response(
				StatusCode::UNAUTHORIZED,
				error_body("UNAUTHENTICATED", "Sign in to continue"),
			);
			let headers_out = response.headers_mut();
			headers_out.insert(
				header::WWW_AUTHENTICATE,
				HeaderValue::from_static(bearer_challenge(path, headers, false, invidious_api)),
			);
			headers_out.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
			response
		}
		Refusal::InvidiousSignIn => {
			let message = if path.starts_with("/api/v1/auth/") {
				"Request must be authenticated"
			} else {
				"Sign in required"
			};
			let mut response = Response::new(Body::from(format!(
				r#"{{"error":{}}}"#,
				super::json::string(message)
			)));
			*response.status_mut() = StatusCode::FORBIDDEN;
			let headers_out = response.headers_mut();
			headers_out.insert(
				header::CONTENT_TYPE,
				HeaderValue::from_static("application/json; charset=utf-8"),
			);
			headers_out.insert(
				header::ACCESS_CONTROL_ALLOW_ORIGIN,
				HeaderValue::from_static("*"),
			);
			response
		}
	}
}

fn json_response(status: StatusCode, body: String) -> Response<Body> {
	let mut response = Response::new(Body::from(body));
	*response.status_mut() = status;
	response.headers_mut().insert(
		header::CONTENT_TYPE,
		HeaderValue::from_static(JSON_CONTENT_TYPE),
	);
	response
}

fn is_invidious_api(path: &str) -> bool {
	path == "/api/v1" || path.starts_with("/api/v1/")
}

/// `/^\/api\/manifest\/dash\/id\/[\w-]{11}$/u`.
fn is_dash_manifest_root(path: &str) -> bool {
	path.strip_prefix("/api/manifest/dash/id/")
		.is_some_and(|id| id.len() == 11 && id.bytes().all(is_word_or_dash))
}

fn is_word_or_dash(byte: u8) -> bool {
	byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-'
}

/// `isOpenPath` for API paths: what a private instance serves to anonymous visitors under `/api`.
/// The paths are `policy.ts`'s `OPEN_PATHS` and `INVIDIOUS_OPEN_PATHS` that start with `/api/`, and
/// its `INVIDIOUS_MEDIA_PATH` manifests. One trailing slash is ignored.
#[must_use]
pub fn is_open_api_path(requested: &str) -> bool {
	const OPEN: [&str; 9] = [
		"/api/auth/sessions",
		"/api/auth/refresh",
		"/api/auth/register",
		"/api/auth/pairings",
		"/api/auth/pairings/token",
		"/api/instance",
		"/api/engine/po-token-ignored",
		"/api/engine/invalidate",
		"/api/engine/limits",
	];

	let path = if requested.len() > 1 {
		requested.strip_suffix('/').unwrap_or(requested)
	} else {
		requested
	};

	if OPEN.contains(&path) || path == "/api/v1/stats" {
		return true;
	}

	// `\/api\/manifest\/dash\/id\/[\w-]{11}\/\d{1,12}\/[\w-]{43}` and `\/api\/manifest\/hls_variant\/.+`
	if let Some(rest) = path.strip_prefix("/api/manifest/hls_variant/") {
		return !rest.is_empty();
	}

	path.strip_prefix("/api/manifest/dash/id/")
		.map(|rest| rest.split('/').collect::<Vec<_>>())
		.is_some_and(|parts| {
			matches!(parts.as_slice(), [id, exp, sig]
				if id.len() == 11 && id.bytes().all(is_word_or_dash)
					&& (1..=12).contains(&exp.len()) && exp.bytes().all(|b| b.is_ascii_digit())
					&& sig.len() == 43 && sig.bytes().all(is_word_or_dash))
		})
}

/// `anonymousBudget(pathname) === 'pages'` for an API path: the routes that may call YouTube and
/// share the pages' anonymous budget on a public instance.
#[must_use]
pub fn draws_on_anonymous_budget(path: &str) -> bool {
	["/api/watch/", "/api/channels/", "/api/playlists/"]
		.iter()
		.any(|prefix| path.starts_with(prefix))
}

/// Whether `foreignPairCodeRedirect` might answer: a cross-site navigation with a `next` parameter.
/// The engine leaves those to Bun.
#[must_use]
pub fn pair_code_edge(method: &Method, uri: &Uri, headers: &HeaderMap) -> bool {
	matches!(*method, Method::GET | Method::HEAD)
		&& js::header(headers, "sec-fetch-site").as_deref() == Some("cross-site")
		&& uri.query().is_some_and(|query| {
			url::form_urlencoded::parse(query.as_bytes()).any(|(key, _)| key == "next")
		})
}

#[cfg(test)]
mod tests {
	use super::*;

	fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
		pairs
			.iter()
			.map(|(name, value)| {
				(
					http::HeaderName::from_bytes(name.as_bytes()).unwrap_or_else(|e| panic!("{e}")),
					HeaderValue::from_str(value).unwrap_or_else(|e| panic!("{e}")),
				)
			})
			.collect()
	}

	const ORIGIN: Option<&str> = Some("http://sousvide.test");

	#[test]
	fn csrf_follows_check_csrf() {
		let put = Method::PUT;
		assert_eq!(csrf_failure(&Method::GET, &headers(&[]), ORIGIN), None);
		assert_eq!(
			csrf_failure(
				&put,
				&headers(&[("origin", "http://sousvide.test")]),
				ORIGIN
			),
			None
		);
		assert_eq!(
			csrf_failure(&put, &headers(&[("origin", "http://evil.test")]), ORIGIN),
			Some("Cross-origin request rejected")
		);
		// `Origin` decides alone, whatever `Sec-Fetch-Site` says
		assert_eq!(
			csrf_failure(
				&put,
				&headers(&[("origin", "null"), ("sec-fetch-site", "same-origin")]),
				ORIGIN
			),
			Some("Cross-origin request rejected")
		);
		assert_eq!(
			csrf_failure(&put, &headers(&[("sec-fetch-site", "none")]), ORIGIN),
			None
		);
		assert_eq!(
			csrf_failure(&put, &headers(&[("sec-fetch-site", "cross-site")]), ORIGIN),
			Some("Cross-site request rejected")
		);
		assert_eq!(
			csrf_failure(&put, &headers(&[]), ORIGIN),
			Some("Unable to verify request origin")
		);
		assert_eq!(
			csrf_failure(&put, &headers(&[("origin", "http://x")]), None),
			Some("Cross-origin request rejected")
		);
	}

	#[test]
	fn exemptions_follow_the_middleware() {
		let bearer = headers(&[("authorization", "Bearer abc")]);
		assert!(csrf_exempt(
			&Method::PUT,
			"/api/hidden/videos/x",
			&bearer,
			false
		));
		// Not a bearer path: pages stay cookie-only
		assert!(!csrf_exempt(&Method::POST, "/account", &bearer, false));
		assert!(csrf_exempt(
			&Method::POST,
			"/api/auth/refresh",
			&headers(&[]),
			false
		));
		assert!(!csrf_exempt(
			&Method::POST,
			"/api/auth/refresh",
			&headers(&[("sec-fetch-site", "cross-site")]),
			false
		));
		assert!(!csrf_exempt(
			&Method::PUT,
			"/api/auth/refresh",
			&headers(&[]),
			false
		));
		// The Invidious API's own credentials, only with the API on
		assert!(csrf_exempt(
			&Method::POST,
			"/api/v1/auth/history/x",
			&bearer,
			true
		));
		assert!(!csrf_exempt(
			&Method::POST,
			"/api/v1/auth/history/x",
			&bearer,
			false
		));
		let sid = headers(&[("cookie", "a=1; SID=svt_x")]);
		assert!(csrf_exempt(
			&Method::POST,
			"/api/v1/auth/history/x",
			&sid,
			true
		));
		let browser = headers(&[("cookie", "SID=svt_x"), ("origin", "http://evil.test")]);
		assert!(!csrf_exempt(
			&Method::POST,
			"/api/v1/auth/history/x",
			&browser,
			true
		));
	}

	#[test]
	fn the_anonymous_gate_follows_the_policy() {
		let private = Instance {
			public_mode: false,
			invidious_api: true,
		};
		let public = Instance {
			public_mode: true,
			invidious_api: true,
		};
		let get = Method::GET;

		assert_eq!(
			anonymous_gate(&get, "/api/hidden", true, private),
			Gate::Pass
		);
		assert_eq!(
			anonymous_gate(&get, "/api/hidden", false, private),
			Gate::Refuse(Refusal::Unauthenticated)
		);
		assert_eq!(
			anonymous_gate(&get, "/api/instance/", false, private),
			Gate::Pass
		);
		assert_eq!(
			anonymous_gate(&get, "/api/v1/auth/feed", false, private),
			Gate::Refuse(Refusal::InvidiousSignIn)
		);
		assert_eq!(
			anonymous_gate(&get, "/api/v1/stats", false, private),
			Gate::Pass
		);
		assert_eq!(
			anonymous_gate(&Method::OPTIONS, "/api/v1/auth/feed", false, private),
			Gate::Pass
		);
		assert_eq!(
			anonymous_gate(&get, "/api/hidden", false, public),
			Gate::Pass
		);
		assert_eq!(
			anonymous_gate(&get, "/api/playlists/PL1", false, public),
			Gate::Forward
		);
		assert_eq!(
			anonymous_gate(&get, "/api/playlists", false, public),
			Gate::Pass
		);
	}

	#[test]
	fn open_api_paths_follow_the_policy() {
		assert!(is_open_api_path("/api/auth/sessions"));
		assert!(is_open_api_path("/api/auth/sessions/"));
		assert!(!is_open_api_path("/api/auth/sessions/abc"));
		assert!(is_open_api_path(
			"/api/manifest/dash/id/abcdefghijk/1700000000/0123456789012345678901234567890123456789abc"
		));
		assert!(!is_open_api_path("/api/manifest/dash/id/abcdefghijk"));
		assert!(is_open_api_path("/api/manifest/hls_variant/x"));
		assert!(!is_open_api_path("/api/hidden"));
	}

	#[test]
	fn refusals_render_like_the_app() {
		let response = refusal_response(
			Refusal::Unauthenticated,
			"/api/hidden",
			&headers(&[("authorization", "Bearer x")]),
			false,
		);
		assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
		assert_eq!(
			response.headers().get(header::WWW_AUTHENTICATE),
			Some(&HeaderValue::from_static(
				r#"Bearer realm="sousvide", error="invalid_token""#
			))
		);
		assert_eq!(
			response.headers().get(header::CACHE_CONTROL),
			Some(&HeaderValue::from_static("no-store"))
		);
	}

	#[test]
	fn site_origin_prefers_the_public_origin() {
		let uri: Uri = "/api/hidden".parse().unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(
			site_origin(
				Some("https://a.test"),
				&headers(&[("host", "b.test")]),
				&uri,
				"http"
			)
			.as_deref(),
			Some("https://a.test")
		);
		assert_eq!(
			site_origin(None, &headers(&[("host", "b.test:81")]), &uri, "https").as_deref(),
			Some("https://b.test:81")
		);
		assert_eq!(site_origin(None, &headers(&[]), &uri, "http"), None);
	}
}
