//! The media byte routes (feature `proxy`), served by the engine so video bytes never pass through
//! Bun. Ported from `features/player/server/proxy.ts`, `invidious-media.ts` and `airplay.ts`, with the
//! parts of `middleware.ts` that apply to them.
//!
//! | Route                                        | TS                          | Here                           |
//! | -------------------------------------------- | --------------------------- | ------------------------------ |
//! | `GET/HEAD/POST /player/proxy/*`              | `proxy`                     | all of it                      |
//! | `GET/HEAD /videoplayback`                    | `videoplayback`             | signed requests                |
//! | `GET/HEAD /player/<id>/airplay/…/seg.*`      | `airplayRelay` (segments)   | verified segment relays        |
//!
//! # What goes to Bun instead
//!
//! The engine answers a request only when it can decide it exactly as the app would. Everything
//! else is forwarded to Bun unchanged ([`Outcome::Forward`]), where the TS route still runs, so the
//! answer stays the app's:
//!
//! - a request whose identity needs Bun: an expired access cookie next to a refresh cookie (Bun
//!   rotates it), Basic credentials, the legacy `session` cookie, or a database the engine can't read;
//! - refusals made before any limit is spent: CSRF failures, a private instance's anonymous visitor,
//!   bad `/videoplayback` and `AirPlay` signatures and targets, malformed `AirPlay` paths;
//! - paths Astro would decode differently than the raw path reads, other methods, `OPTIONS`;
//! - `AirPlay` playlists (they are rewritten with `hls-rewrite.ts`), `/sb/*` (an image route that
//!   shares `proxyImage` with `/vi` and `/ggpht`), live VP9 segments and storyboard sheets (both need
//!   the video's player data from youtubei.js).
//!
//! # Who owns which state
//!
//! With `proxy` on, the engine owns the proxy's limiter buckets (`<subject>:proxy`,
//! `<subject>:airplay`), the six stream slots per subject and the daily byte budget for the routes
//! it serves. The few requests forwarded to Bun after a limit could apply (an identity refresh, once
//! every ten minutes per browser) are counted by Bun's own copies, as are live VP9 segments.
//! `proxy_bytes_total` and `proxy_streams` are exported by both processes and summed by the merged
//! `/metrics`.

pub mod config;
pub mod path;
pub mod relay;
pub mod sabr;
pub mod targets;

/// The session store moved to [`crate::auth::session_store`], which the API routes share.
pub use crate::auth::session_store as store;

mod routes;

use std::io::Write as _;
use std::sync::atomic::{AtomicI64, AtomicU64};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use axum::body::Body;
use bytes::Bytes;
use http::header::{self, HeaderMap, HeaderName, HeaderValue};
use http::{Method, Request, Response, StatusCode};
use url::Url;

use self::config::MediaConfig;
use self::sabr::Findings;
use self::store::SqliteSessionStore;
use crate::auth::access::AccessVerifier;
use crate::auth::identity::{IdentityResolver, bearer_challenge, is_bearer_path};
use crate::auth::media_url::MediaUrls;
use crate::auth::secrets::AuthSecrets;
use crate::auth::signed_url::AirplayUrls;
use crate::auth::ticket::Tickets;
use crate::limits::log::LimitLog;
use crate::limits::proxy_quota::ProxyQuota;
use crate::limits::rate::RateLimiter;
use crate::limits::refusal::Refusal;
use crate::upstream::client::UpstreamClient;

/// The counters the engine's `/metrics` reads: `sousvide_proxy_bytes_total` and
/// `sousvide_proxy_streams`, the same series `proxy.ts` exports.
#[derive(Debug, Default)]
pub struct MediaStats {
	pub bytes: AtomicU64,
	pub streams: AtomicI64,
}

/// Called once per request the engine answers here: route pattern (as Astro names it), method,
/// status and seconds until the response head, for `sousvide_http_requests_total` and
/// `sousvide_http_request_duration_seconds`.
pub type RequestObserver = Box<dyn Fn(&str, &str, u16, f64) + Send + Sync>;

/// How the engine reaches its Bun child for the one report it sends (an ignored PO token).
#[derive(Debug, Clone)]
pub struct ChildLink {
	pub port: u16,
	pub secret: String,
	/// Bun's limits socket (`SOUSVIDE_ENGINE_SOCKET`, [`crate::api::bun_socket`]), when there is one.
	pub socket: Option<std::path::PathBuf>,
}

/// What a media request comes to.
pub enum Outcome {
	/// The engine's answer.
	Response(Response<Body>),
	/// The request, untouched, for the child to answer.
	Forward(Request<Body>),
}

/// The keys derived from the auth secrets, loaded once they exist (Bun writes the `auth-secret` file
/// on its first boot).
struct Keys {
	tickets: Tickets,
	media_urls: MediaUrls,
	airplay: AirplayUrls,
	resolver: Arc<IdentityResolver>,
}

/// State shared by the routes and the bodies they hand out.
pub(crate) struct Shared {
	config: MediaConfig,
	client: UpstreamClient,
	child_client: UpstreamClient,
	child: ChildLink,
	limiter: RateLimiter,
	quota: ProxyQuota,
	limit_log: LimitLog,
	keys: OnceLock<Arc<Keys>>,
	store: Arc<SqliteSessionStore>,
	stats: Arc<MediaStats>,
	observer: Option<RequestObserver>,
}

/// The media routes.
pub struct Media {
	shared: Arc<Shared>,
}

impl std::fmt::Debug for Media {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("Media").finish_non_exhaustive()
	}
}

/// The security headers `middleware.ts` sets on every response it handles.
const SECURITY_HEADERS: [(&str, &str); 4] = [
	("referrer-policy", "same-origin"),
	(
		"permissions-policy",
		"interest-cohort=(), browsing-topics=()",
	),
	("x-content-type-options", "nosniff"),
	("cross-origin-opener-policy", "same-origin"),
];

/// `Math.round` of a duration in milliseconds.
pub(crate) fn rounded_ms(elapsed: Duration) -> u64 {
	u64::try_from(elapsed.as_micros().saturating_add(500) / 1000).unwrap_or(u64::MAX)
}

/// One line on stdout, where `console.log` writes (`invariant.log`).
pub(crate) fn stdout_line(line: &str) {
	let mut out = std::io::stdout().lock();
	let _ = writeln!(out, "{line}");
}

/// `upgradeInsecureRequests` from `middleware.ts`.
#[must_use]
pub fn upgrade_insecure_requests(csp: &str, https: bool) -> String {
	if !https
		|| csp
			.split(';')
			.any(|directive| crate::js::trim(directive) == "upgrade-insecure-requests")
	{
		return csp.to_owned();
	}

	let policy = csp.trim_end_matches(|c: char| c == ';' || crate::js::is_js_whitespace(c));

	if policy.is_empty() {
		csp.to_owned()
	} else {
		format!("{policy}; upgrade-insecure-requests")
	}
}

fn text(status: StatusCode, body: &'static str) -> Response<Body> {
	let mut response = Response::new(Body::from(body));
	*response.status_mut() = status;
	response.headers_mut().insert(
		header::CONTENT_TYPE,
		HeaderValue::from_static("text/plain;charset=utf-8"),
	);
	response
}

fn json(status: StatusCode, body: &'static str) -> Response<Body> {
	let mut response = Response::new(Body::from(body));
	*response.status_mut() = status;
	response.headers_mut().insert(
		header::CONTENT_TYPE,
		HeaderValue::from_static("application/json;charset=utf-8"),
	);
	response
}

fn refused(refusal: Refusal) -> Response<Body> {
	let mut response = Response::new(Body::from(refusal.body));
	*response.status_mut() = refusal.status;
	*response.headers_mut() = refusal.headers;
	response
}

impl Media {
	/// The media routes for `config`, reading identity through `store` (on the engine's shared
	/// handle on `config.database_path`, and shared with the API routes). Fails only when the TLS
	/// provider can't be set up.
	pub fn new(
		config: MediaConfig,
		store: Arc<SqliteSessionStore>,
		child: ChildLink,
		observer: Option<RequestObserver>,
	) -> Result<Self, String> {
		let mut config = config;
		let now = crate::unix_ms();
		let client = UpstreamClient::new(config.upstream_override.take())?;
		let quota = ProxyQuota::new(config.daily_bytes, now);

		Ok(Self {
			shared: Arc::new(Shared {
				client,
				child_client: UpstreamClient::new(None)?,
				child,
				limiter: RateLimiter::new(now),
				quota,
				limit_log: LimitLog::new(|line| eprintln!("{line}")),
				keys: OnceLock::new(),
				store,
				stats: Arc::new(MediaStats::default()),
				observer,
				config,
			}),
		})
	}

	/// The byte and stream counters, for `/metrics`.
	#[must_use]
	pub fn stats(&self) -> Arc<MediaStats> {
		Arc::clone(&self.shared.stats)
	}

	/// Answers a media request, or gives it back to be forwarded. `peer` is the socket's address as
	/// Node prints it; `proto` is the listener's scheme (`http` or `https`), which the app's
	/// `siteOrigin` reads from `X-Forwarded-Proto`.
	pub async fn handle(&self, request: Request<Body>, peer: &str, proto: &str) -> Outcome {
		let started = Instant::now();
		let path = request.uri().path().to_owned();
		let method = request.method().clone();
		let client_ip = self.shared.config.trust_proxy.client_ip(
			peer,
			crate::js::header(request.headers(), "x-forwarded-for").as_deref(),
		);

		let (route, outcome) = if path == "/videoplayback" || path == "/videoplayback/" {
			(
				"/videoplayback",
				self.shared.videoplayback(request, &client_ip).await,
			)
		} else if path == "/player/proxy" || path.starts_with("/player/proxy/") {
			(
				"/player/proxy/[...path]",
				self.shared.player_proxy(request, &client_ip, proto).await,
			)
		} else if path.starts_with("/player/") && path.contains("/airplay/") {
			(
				"/player/[id]/airplay/[exp]/[sig]/[name]",
				self.shared.airplay(request, &client_ip).await,
			)
		} else {
			return Outcome::Forward(request);
		};

		if let (Outcome::Response(response), Some(observer)) = (&outcome, &self.shared.observer) {
			observer(
				route,
				method.as_str(),
				response.status().as_u16(),
				started.elapsed().as_secs_f64(),
			);
		}

		outcome
	}
}

impl Media {
	/// The user a request is signed in as, after the middleware's CSRF check, for an API route the
	/// engine answers itself (the bench job trigger, `route.authorized('user', …)`). `None` whenever
	/// Bun must answer: a failed CSRF check, an anonymous visitor (Bun's 401), or an identity only
	/// Bun can settle (a refresh, Basic credentials, the legacy cookie, no secrets yet).
	pub async fn signed_in_user(
		&self,
		parts: &http::request::Parts,
		proto: &str,
	) -> Option<String> {
		if !self.shared.csrf_passes(parts, proto) {
			return None;
		}

		let keys = self.shared.keys()?;
		self.shared.identity(&keys, parts).await.flatten()
	}

	/// The headers the middleware adds to a signed-in API response for `path`.
	#[must_use]
	pub fn finish_api(
		&self,
		response: Response<Body>,
		path: &str,
		request_headers: &HeaderMap,
	) -> Response<Body> {
		self.shared.finish(response, path, true, request_headers)
	}
}

impl Shared {
	/// The keys, once the secrets exist.
	fn keys(&self) -> Option<Arc<Keys>> {
		if let Some(keys) = self.keys.get() {
			return Some(Arc::clone(keys));
		}

		let secrets = match AuthSecrets::read(&self.config.auth_secrets, &self.config.data_dir) {
			Ok(Some(secrets)) => secrets,
			Ok(None) => return None,
			Err(error) => {
				eprintln!("[engine] cannot read the auth secrets: {error}");
				return None;
			}
		};

		let keys = Arc::new(Keys {
			tickets: Tickets::new(&secrets),
			media_urls: MediaUrls::new(&secrets),
			airplay: AirplayUrls::new(&secrets),
			resolver: Arc::new(IdentityResolver::new(
				AccessVerifier::new(&secrets),
				self.config.https,
				self.config.invidious_api,
			)),
		});
		let _ = self.keys.set(keys);
		self.keys.get().cloned()
	}

	/// The headers `middleware.ts` adds to every response it lets through, for `path`: the bearer
	/// challenge on a 401, the security headers, the HTTPS upgrade in a CSP and, for the proxy, CORP.
	fn finish(
		&self,
		mut response: Response<Body>,
		path: &str,
		signed_in: bool,
		request_headers: &HeaderMap,
	) -> Response<Body> {
		let invidious = self.config.invidious_api;
		let status = response.status();
		let headers = response.headers_mut();

		if status == StatusCode::UNAUTHORIZED
			&& is_bearer_path(path, invidious)
			&& !headers.contains_key(header::WWW_AUTHENTICATE)
		{
			headers.insert(
				header::WWW_AUTHENTICATE,
				HeaderValue::from_static(bearer_challenge(
					path,
					request_headers,
					signed_in,
					invidious,
				)),
			);
		}

		for (name, value) in SECURITY_HEADERS {
			headers.insert(
				HeaderName::from_static(name),
				HeaderValue::from_static(value),
			);
		}

		if let Some(csp) = headers
			.get(header::CONTENT_SECURITY_POLICY)
			.and_then(|value| value.to_str().ok())
		{
			let upgraded = upgrade_insecure_requests(csp, self.config.https);

			if let Ok(value) = HeaderValue::from_str(&upgraded) {
				headers.insert(header::CONTENT_SECURITY_POLICY, value);
			}
		}

		if path.starts_with("/player/proxy/") {
			headers.insert(
				HeaderName::from_static("cross-origin-resource-policy"),
				HeaderValue::from_static("same-origin"),
			);
		}

		response
	}

	/// Logs what a SABR scan found and passes an ignored PO token on to Bun.
	fn report(&self, findings: Findings) {
		if let Some(line) = findings.log {
			stdout_line(&line);
		}

		let Some(token) = findings.ignored_token else {
			return;
		};

		let Ok(runtime) = tokio::runtime::Handle::try_current() else {
			return;
		};

		let client = self.child_client.clone();
		let link = self.child.clone();

		runtime.spawn(async move {
			let Ok(url) = Url::parse(&format!(
				"http://127.0.0.1:{}/api/engine/po-token-ignored",
				link.port
			)) else {
				return;
			};
			let mut headers = HeaderMap::new();

			if let Ok(secret) = HeaderValue::from_str(&link.secret) {
				headers.insert("x-sousvide-engine", secret);
			}

			headers.insert("x-sousvide-probe", HeaderValue::from_static("1"));
			headers.insert("sec-fetch-site", HeaderValue::from_static("same-origin"));
			headers.insert(
				header::CONTENT_TYPE,
				HeaderValue::from_static("text/plain;charset=utf-8"),
			);
			let body = Bytes::from(crate::js::to_base64url(&token));

			if let Err(error) = client.send(Method::POST, &url, headers, body).await {
				eprintln!("[engine] cannot report an ignored PO token to the web process: {error}");
			}
		});
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn upgrades_insecure_requests_like_the_middleware() {
		let csp = "default-src 'none'; sandbox";

		assert_eq!(upgrade_insecure_requests(csp, false), csp);
		assert_eq!(
			upgrade_insecure_requests(csp, true),
			"default-src 'none'; sandbox; upgrade-insecure-requests"
		);
		assert_eq!(
			upgrade_insecure_requests("default-src 'none'; \u{feff};", true),
			"default-src 'none'; upgrade-insecure-requests"
		);
		assert_eq!(
			upgrade_insecure_requests("a; upgrade-insecure-requests ", true),
			"a; upgrade-insecure-requests "
		);
		assert_eq!(upgrade_insecure_requests(" ;", true), " ;");
	}

	#[test]
	fn rounds_milliseconds_like_math_round() {
		assert_eq!(rounded_ms(Duration::from_micros(1499)), 1);
		assert_eq!(rounded_ms(Duration::from_micros(1500)), 2);
	}
}
