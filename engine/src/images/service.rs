//! The image routes as the engine serves them: `/_image`, `/vi/*`, `/ggpht/*`, `/img/*` and
//! `/avatars/*`, answering what the app answers, headers included (its middleware's as well as the
//! route's).
//!
//! # What the engine serves, and what it leaves to Bun
//!
//! The engine answers a request only when it can decide it exactly as the app would. Everything else
//! is [`Handled::Forward`]ed to Bun unchanged, which then answers as it always has:
//!
//! - methods other than `GET` and `HEAD` (preflights, and the 404s of the others);
//! - paths outside the plain form of each route ([`super::paths::route`]);
//! - a cross-site navigation carrying `next`, which the middleware may redirect for a pairing code;
//! - `/_image` with a local source (the channel banner): Astro's own endpoint transforms it;
//! - any request the app would turn away or would need to write for: no signed-in user on a private
//!   instance (Bun redirects or answers 401), a signed URL that doesn't verify, an expired access
//!   cookie with a refresh cookie (Bun rotates it), Invidious credentials on `/vi` and `/ggpht`
//!   (Bun checks Basic passwords and records API-token use);
//! - an avatar read the database refuses (not migrated yet, locked past the timeout).
//!
//! A forwarded request costs nothing here: decisions that spend something (the anonymous image
//! budget) are only taken once the engine knows it will answer.
//!
//! # The transform cache
//!
//! `/_image` serves a hit straight from the disk cache ([`ImageCache`]). A miss runs once per key
//! however many requests ask ([`SingleFlight`]): it fetches the source (following redirects only to
//! allowed hosts, as Astro's `fetchWithRedirects` does), transforms it on the blocking pool, at most
//! one transform per CPU at a time, and stores the result. A failed cache write is logged and the
//! image served uncached.
//!
//! Unlike the app, `/_image` answers a matching `If-None-Match` with 304: its `ETag` is already the
//! hash of the bytes, so the revalidation a reload sends needs no body.

use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::body::Body;
use bytes::Bytes;
use http::header::{self, HeaderMap, HeaderName, HeaderValue};
use http::{Method, Response, StatusCode, Uri};
use tokio::sync::Semaphore;
use url::Url;

use super::cache::{ImageCache, etag_of};
use super::db::{AvatarSize, Database, SessionCache, SessionReads, avatar};
use super::fetch::{ImageUpstream, UpstreamResponse, read_body};
use super::params::{Decision, ImageQuery, RemoteTransform, is_remote_allowed};
use super::paths::{self, ImageRoute};
use super::pipeline;
use super::settings::ImageSettings;
use super::single_flight::SingleFlight;
use crate::auth::access::AccessVerifier;
use crate::auth::identity::{IdentityResolver, Resolution, is_compat_path};
use crate::auth::media_url::{MediaUrls, is_video_id};
use crate::auth::secrets::AuthSecrets;
use crate::auth::ticket::{TICKET_HEADER, Tickets};
use crate::js;
use crate::limits::anonymous_budget::{AnonymousRequest, anonymous_budget_denial};
use crate::limits::rate::RateLimiter;

/// The largest source `/_image` reads. Thumbnails are a few hundred kilobytes at most.
pub const MAX_SOURCE_BYTES: usize = 64 * 1024 * 1024;

/// Astro's `fetchWithRedirects` limit.
const REDIRECT_LIMIT: usize = 10;

/// How often a missing `auth-secret` file is looked for again (Bun writes it on its first boot).
const SECRETS_RETRY: Duration = Duration::from_secs(1);

/// `proxyImage`'s raster types: SVG and HTML can run script when opened directly.
const RASTER_TYPES: [&str; 5] = [
	"image/jpeg",
	"image/png",
	"image/webp",
	"image/avif",
	"image/gif",
];

/// The headers the middleware sets on every response (`middleware.ts`).
const MIDDLEWARE_HEADERS: [(&str, &str); 4] = [
	("referrer-policy", "same-origin"),
	(
		"permissions-policy",
		"interest-cohort=(), browsing-topics=()",
	),
	("x-content-type-options", "nosniff"),
	("cross-origin-opener-policy", "same-origin"),
];

/// `Response.json`'s content type in Bun.
const JSON: &str = "application/json;charset=utf-8";

/// `INVIDIOUS_JSON`'s content type.
const INVIDIOUS_JSON: &str = "application/json; charset=utf-8";

/// What the engine did with a request.
#[derive(Debug)]
pub enum Handled {
	/// The engine answered. `route` is the Astro route pattern, for the request metrics.
	Respond {
		response: Response<Body>,
		route: &'static str,
	},
	/// Bun answers: send the request on unchanged.
	Forward,
}

/// A request as the image routes read it. `GET` and `HEAD` carry no body, so the caller keeps the
/// request itself and forwards it whole when told to.
#[derive(Debug, Clone, Copy)]
pub struct ImageRequest<'a> {
	pub method: &'a Method,
	pub uri: &'a Uri,
	pub headers: &'a HeaderMap,
	/// The client address, resolved with `SOUSVIDE_TRUST_PROXY`.
	pub client_ip: &'a str,
}

/// An image ready to send.
#[derive(Debug, Clone)]
struct Image {
	bytes: Bytes,
	format: String,
	etag: Arc<str>,
}

/// A transform's outcome: an image, nothing (the source couldn't be fetched: 404), or an error (500).
type Transformed = Result<Option<Image>, String>;

/// The signing secrets and what is built from them.
#[derive(Debug)]
struct Auth {
	identity: IdentityResolver,
	media_urls: MediaUrls,
	tickets: Tickets,
}

#[derive(Debug, Default)]
struct AuthState {
	loaded: Option<Arc<Auth>>,
	tried: Option<Instant>,
}

/// Who a request is, as far as the route needs to know.
enum Who {
	User,
	Anonymous,
	/// Only Bun can tell (or must be the one to act).
	Bun,
}

/// Whether a request may be served, and by whom.
enum Access {
	Serve,
	/// Serve, after the anonymous budget for `/_image` says so.
	ServeAnonymous,
	Forward,
}

/// The image routes and their state.
pub struct ImageService {
	settings: ImageSettings,
	cache: Arc<ImageCache>,
	upstream: Arc<dyn ImageUpstream>,
	flights: SingleFlight<Transformed>,
	cpu: Arc<Semaphore>,
	database: Database,
	sessions: SessionCache,
	auth: Mutex<AuthState>,
	limiter: RateLimiter,
}

impl std::fmt::Debug for ImageService {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("ImageService")
			.field("cache", &self.cache.dir())
			.finish_non_exhaustive()
	}
}

/// The endpoint's plain answers (`new Response('Forbidden', { status: 403 })`): through Astro's Node
/// adapter they reach the client without a `Content-Type`.
fn text(status: StatusCode, body: &'static str) -> Response<Body> {
	let mut response = Response::new(Body::from(body));
	*response.status_mut() = status;
	response
}

fn json(status: StatusCode, content_type: &'static str, body: &'static str) -> Response<Body> {
	let mut response = Response::new(Body::from(body));
	*response.status_mut() = status;
	response
		.headers_mut()
		.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
	response
}

fn empty(status: StatusCode) -> Response<Body> {
	let mut response = Response::new(Body::empty());
	*response.status_mut() = status;
	response
}

/// `noneMatch`: whether `If-None-Match` names `etag` (quoted), `*`, or a weak form of it.
#[must_use]
pub fn none_match(headers: &HeaderMap, etag: &str) -> bool {
	js::header(headers, "if-none-match").is_some_and(|header| {
		header.split(',').any(|tag| {
			let value = tag.trim();
			value == "*" || value.strip_prefix("W/").unwrap_or(value) == etag
		})
	})
}

/// `upgradeInsecureRequests`: appends the directive to a CSP on an HTTPS site.
fn upgrade_insecure_requests(csp: &str) -> Option<String> {
	if csp
		.split(';')
		.any(|directive| directive.trim() == "upgrade-insecure-requests")
	{
		return None;
	}

	let policy = csp.trim_end_matches(|c: char| c == ';' || js::is_js_whitespace(c));

	(!policy.is_empty()).then(|| format!("{policy}; upgrade-insecure-requests"))
}

/// Whether a request carries Invidious credentials of any kind (`Authorization`, or the `SID`
/// cookie that names an API token).
fn carries_compat_credentials(headers: &HeaderMap) -> bool {
	headers.contains_key(header::AUTHORIZATION)
		|| js::header(headers, "cookie").is_some_and(|cookie| {
			cookie.split(';').any(|pair| {
				pair.split('=')
					.next()
					.is_some_and(|name| name.trim() == "SID")
			})
		})
}

/// The first value of `name` in a raw query, form-decoded (`searchParams.get`).
fn query_value(query: Option<&str>, name: &str) -> Option<String> {
	form_urlencoded::parse(query.unwrap_or("").as_bytes())
		.find(|(key, _)| key == name)
		.map(|(_, value)| value.into_owned())
}

/// Whether a raw query names `name` (`searchParams.has`).
fn query_has(query: Option<&str>, name: &str) -> bool {
	form_urlencoded::parse(query.unwrap_or("").as_bytes()).any(|(key, _)| key == name)
}

impl ImageService {
	/// The service over `settings`, fetching with `upstream`, with a database handle of its own on
	/// `settings.database_path`.
	#[must_use]
	pub fn new(settings: ImageSettings, upstream: Arc<dyn ImageUpstream>) -> Self {
		let database = Database::new(settings.database_path.clone());
		Self::with_database(settings, upstream, database)
	}

	/// The service over `settings`, reading the database through `database` (the engine's shared
	/// handle).
	#[must_use]
	pub fn with_database(
		settings: ImageSettings,
		upstream: Arc<dyn ImageUpstream>,
		database: Database,
	) -> Self {
		let workers = std::thread::available_parallelism().map_or(2, std::num::NonZero::get);

		Self {
			cache: Arc::new(ImageCache::new(
				settings.cache_dir.clone(),
				settings.cache_bytes,
			)),
			database,
			settings,
			upstream,
			flights: SingleFlight::new(),
			cpu: Arc::new(Semaphore::new(workers)),
			sessions: SessionCache::new(),
			auth: Mutex::new(AuthState::default()),
			limiter: RateLimiter::new(crate::unix_ms()),
		}
	}

	/// The transform cache.
	#[must_use]
	pub fn cache(&self) -> &Arc<ImageCache> {
		&self.cache
	}

	/// The secrets, once they can be read: `SOUSVIDE_AUTH_SECRETS`, or the `auth-secret` file Bun
	/// writes on its first boot (looked for again at most every second until it exists).
	fn auth(&self) -> Option<Arc<Auth>> {
		let mut state = self.auth.lock().unwrap_or_else(PoisonError::into_inner);

		if let Some(auth) = &state.loaded {
			return Some(Arc::clone(auth));
		}

		if state
			.tried
			.is_some_and(|tried| tried.elapsed() < SECRETS_RETRY)
		{
			return None;
		}

		state.tried = Some(Instant::now());

		let secrets = match AuthSecrets::read(&self.settings.auth_secrets, &self.settings.data_dir)
		{
			Ok(Some(secrets)) => secrets,
			Ok(None) => return None,
			Err(error) => {
				eprintln!("[image] cannot read the auth secrets: {error}");
				return None;
			}
		};

		let auth = Arc::new(Auth {
			identity: IdentityResolver::new(
				AccessVerifier::new(&secrets),
				self.settings.https,
				self.settings.invidious_api,
			),
			media_urls: MediaUrls::new(&secrets),
			tickets: Tickets::new(&secrets),
		});
		state.loaded = Some(Arc::clone(&auth));
		Some(auth)
	}

	/// Who the request names, resolving with cached session reads and filling the cache once.
	async fn who(&self, path: &str, headers: &HeaderMap) -> Who {
		let Some(auth) = self.auth() else {
			return Who::Bun;
		};

		for _ in 0..2 {
			let reads = SessionReads::new(&self.sessions);
			let resolution = auth
				.identity
				.resolve(path, headers, &reads, crate::unix_ms());

			if reads.asked_for_api_token() {
				return Who::Bun;
			}

			if reads.complete() {
				return match resolution {
					Resolution::SignedIn(_) => Who::User,
					Resolution::Anonymous { .. } => Who::Anonymous,
					Resolution::Defer(_) => Who::Bun,
				};
			}

			if let Err(error) = self.sessions.fill(&self.database, reads).await {
				eprintln!("[image] cannot read sessions: {error}");
				return Who::Bun;
			}
		}

		Who::Bun
	}

	/// Pages and resources a private instance keeps from anonymous visitors: served to a signed-in
	/// user, else left to Bun's refusal.
	async fn signed_in_or_forward(&self, path: &str, headers: &HeaderMap) -> Access {
		match self.who(path, headers).await {
			Who::User => Access::Serve,
			Who::Anonymous | Who::Bun => Access::Forward,
		}
	}

	/// Who may load `route`: the middleware's gate and the route's own checks.
	async fn access(&self, route: &ImageRoute<'_>, request: &ImageRequest<'_>) -> Access {
		let path = request.uri.path();
		let headers = request.headers;
		let query = request.uri.query();

		match route {
			ImageRoute::Transform => {
				match (self.settings.public_mode, self.who(path, headers).await) {
					(_, Who::User) => Access::Serve,
					(true, Who::Anonymous) => Access::ServeAnonymous,
					_ => Access::Forward,
				}
			}
			ImageRoute::Thumbnail { .. } | ImageRoute::Ggpht { .. } => {
				if is_compat_path(path, self.settings.invidious_api)
					&& carries_compat_credentials(headers)
				{
					return Access::Forward;
				}

				// `authorize` in `image-routes.ts`.
				if query_has(query, "sigh") || query_has(query, "sve") {
					let Some(auth) = self.auth() else {
						return Access::Forward;
					};
					let path = request
						.uri
						.path_and_query()
						.map_or("/", http::uri::PathAndQuery::as_str);
					let Ok(url) = Url::parse(&format!("http://localhost{path}")) else {
						return Access::Forward;
					};
					let now_s = i64::try_from(crate::unix_ms() / 1000).unwrap_or(i64::MAX);

					return if auth.media_urls.verify_aux_url(&url, now_s) {
						Access::Serve
					} else {
						Access::Forward
					};
				}

				if self.settings.public_mode {
					Access::Serve
				} else {
					self.signed_in_or_forward(path, headers).await
				}
			}
			ImageRoute::ImgThumbnail { .. }
			| ImageRoute::ImgUser { .. }
			| ImageRoute::Avatar { .. } => {
				if self.settings.public_mode {
					Access::Serve
				} else {
					self.signed_in_or_forward(path, headers).await
				}
			}
		}
	}

	/// Serves an image route, or says Bun must.
	pub async fn handle(&self, request: ImageRequest<'_>) -> Handled {
		if request.method != Method::GET && request.method != Method::HEAD {
			return Handled::Forward;
		}

		let Some(route) = paths::route(request.uri.path()) else {
			return Handled::Forward;
		};

		// `foreignPairCodeRedirect` may answer a cross-site navigation that carries `next`.
		if request
			.headers
			.get("sec-fetch-site")
			.is_some_and(|site| site == "cross-site")
			&& query_has(request.uri.query(), "next")
		{
			return Handled::Forward;
		}

		// A local `/_image` source is Astro's to transform, budget and all.
		let decision = matches!(route, ImageRoute::Transform)
			.then(|| super::params::decide(&ImageQuery::parse(request.uri.query().unwrap_or(""))));

		if decision == Some(Decision::Local) {
			return Handled::Forward;
		}

		let response = match self.access(&route, &request).await {
			Access::Forward => return Handled::Forward,
			Access::ServeAnonymous => match self.anonymous_budget(&request) {
				Some(refused) => Some(refused),
				None => self.serve(&route, &request, decision).await,
			},
			Access::Serve => self.serve(&route, &request, decision).await,
		};

		// `None`: the avatar route's database refused, so Bun answers, as it would have.
		let Some(response) = response else {
			return Handled::Forward;
		};

		Handled::Respond {
			response: self.finish(response, request),
			route: route.pattern(),
		}
	}

	/// `anonymousBudgetDenial` for `/_image`: the 429 once a signed-out client, or all of them
	/// together, used up the image budget.
	fn anonymous_budget(&self, request: &ImageRequest<'_>) -> Option<Response<Body>> {
		let auth = self.auth()?;
		let ticket = js::header(request.headers, TICKET_HEADER);
		let refusal = anonymous_budget_denial(
			&AnonymousRequest {
				path: request.uri.path(),
				user_id: None,
				client_ip: request.client_ip,
				ticket: ticket.as_deref(),
			},
			true,
			&self.limiter,
			&auth.tickets,
			crate::unix_ms(),
		)?;

		let mut response = Response::new(Body::from(refusal.body));
		*response.status_mut() = refusal.status;
		*response.headers_mut() = refusal.headers;
		Some(response)
	}

	/// The route's answer; `None` when Bun must answer after all.
	async fn serve(
		&self,
		route: &ImageRoute<'_>,
		request: &ImageRequest<'_>,
		decision: Option<Decision>,
	) -> Option<Response<Body>> {
		Some(match *route {
			ImageRoute::Transform => match decision {
				Some(Decision::Remote(transform)) => {
					self.transform(&transform, request.headers).await
				}
				Some(Decision::Forbidden) => text(StatusCode::FORBIDDEN, "Forbidden"),
				Some(Decision::Unsupported) => {
					text(StatusCode::BAD_REQUEST, "Unsupported image size")
				}
				Some(Decision::ServerError | Decision::Local) | None => {
					text(StatusCode::INTERNAL_SERVER_ERROR, "Internal Server Error")
				}
			},
			ImageRoute::Thumbnail { id, file } => {
				let response = match paths::invidious_thumbnail_file(file) {
					Some(file) if is_video_id(id) => {
						self.proxy(&paths::thumbnail_url(id, file)).await
					}
					_ => json(
						StatusCode::NOT_FOUND,
						INVIDIOUS_JSON,
						r#"{"error":"Invalid image"}"#,
					),
				};
				media_cors(response)
			}
			ImageRoute::Ggpht { path } => {
				let response = if paths::is_invidious_ggpht_path(path) {
					self.proxy(&format!("https://yt3.ggpht.com/{path}")).await
				} else {
					json(
						StatusCode::NOT_FOUND,
						INVIDIOUS_JSON,
						r#"{"error":"Invalid image"}"#,
					)
				};
				media_cors(response)
			}
			ImageRoute::ImgThumbnail { id, filename } => {
				if paths::is_img_thumbnail(id, filename) {
					self.proxy(&paths::thumbnail_url(id, filename)).await
				} else {
					empty(StatusCode::BAD_REQUEST)
				}
			}
			ImageRoute::ImgUser { path } => {
				if paths::is_user_image_path(path) {
					self.proxy(&format!("https://yt3.ggpht.com/{path}")).await
				} else {
					json(
						StatusCode::BAD_REQUEST,
						JSON,
						r#"{"errorMessage":"invalid image path"}"#,
					)
				}
			}
			ImageRoute::Avatar { user_id, etag } => {
				return self
					.avatar(user_id, etag, request.uri.query(), request.headers)
					.await;
			}
		})
	}

	/// The middleware's part of every response, and `HEAD`'s empty body.
	fn finish(&self, mut response: Response<Body>, request: ImageRequest<'_>) -> Response<Body> {
		let headers = response.headers_mut();

		for (name, value) in MIDDLEWARE_HEADERS {
			headers.insert(
				HeaderName::from_static(name),
				HeaderValue::from_static(value),
			);
		}

		if self.settings.https
			&& let Some(upgraded) = headers
				.get(header::CONTENT_SECURITY_POLICY)
				.and_then(|csp| csp.to_str().ok())
				.and_then(upgrade_insecure_requests)
			&& let Ok(value) = HeaderValue::from_str(&upgraded)
		{
			headers.insert(header::CONTENT_SECURITY_POLICY, value);
		}

		let path = request.uri.path();

		// Spectre-style reads of the bytes from another origin.
		if path.starts_with("/img/") || path.starts_with("/avatars/") {
			headers.insert(
				HeaderName::from_static("cross-origin-resource-policy"),
				HeaderValue::from_static("same-origin"),
			);
		}

		if request.method == Method::HEAD {
			let (parts, _) = response.into_parts();
			return Response::from_parts(parts, Body::empty());
		}

		response
	}

	/// `proxyImage`: streams an image from Google, raster formats only.
	async fn proxy(&self, upstream: &str) -> Response<Body> {
		let Ok(url) = Url::parse(upstream) else {
			return empty(StatusCode::BAD_GATEWAY);
		};

		let Ok(UpstreamResponse {
			status,
			headers,
			body,
		}) = self.upstream.get(&url).await
		else {
			return empty(StatusCode::BAD_GATEWAY);
		};

		if !status.is_success() {
			return empty(if status == StatusCode::NOT_FOUND {
				StatusCode::NOT_FOUND
			} else {
				StatusCode::BAD_GATEWAY
			});
		}

		let content_type = headers.get(header::CONTENT_TYPE).cloned();
		let media_type = content_type
			.as_ref()
			.and_then(|value| value.to_str().ok())
			.and_then(|value| value.split(';').next())
			.map_or_else(String::new, |value| js::trim(value).to_ascii_lowercase());

		let Some(content_type) =
			content_type.filter(|_| RASTER_TYPES.contains(&media_type.as_str()))
		else {
			return empty(StatusCode::BAD_GATEWAY);
		};

		let mut response = Response::new(body);
		let out = response.headers_mut();
		out.insert(header::CONTENT_TYPE, content_type);
		out.insert(
			header::CACHE_CONTROL,
			HeaderValue::from_static("public, max-age=86400, immutable"),
		);
		out.insert(
			header::X_CONTENT_TYPE_OPTIONS,
			HeaderValue::from_static("nosniff"),
		);
		out.insert(
			header::CONTENT_SECURITY_POLICY,
			HeaderValue::from_static("default-src 'none'; sandbox"),
		);

		if let Some(length) = headers
			.get(header::CONTENT_LENGTH)
			.filter(|length| !length.is_empty())
		{
			out.insert(header::CONTENT_LENGTH, length.clone());
		}

		response
	}

	/// The avatar route (`src/pages/avatars/[userId]/[etag].webp.ts`); `None` when the database
	/// can't be read.
	async fn avatar(
		&self,
		user_id: &str,
		etag: &str,
		query: Option<&str>,
		headers: &HeaderMap,
	) -> Option<Response<Body>> {
		let size = query_value(query, "s");

		if !paths::is_avatar_user_id(user_id)
			|| !paths::is_avatar_etag(etag)
			|| size
				.as_deref()
				.is_some_and(|size| size != "64" && size != "256")
		{
			return Some(json(
				StatusCode::BAD_REQUEST,
				JSON,
				r#"{"error":{"code":"INVALID_AVATAR_PATH","message":"Invalid avatar path"}}"#,
			));
		}

		let size = if size.as_deref() == Some("64") {
			AvatarSize::Small
		} else {
			AvatarSize::Large
		};

		let image = match avatar(&self.database, user_id, etag, size).await {
			Ok(Some(image)) => image,
			Ok(None) => {
				return Some(json(
					StatusCode::NOT_FOUND,
					JSON,
					r#"{"error":{"code":"NOT_FOUND","message":"No such avatar"}}"#,
				));
			}
			Err(error) => {
				eprintln!("[image] cannot read avatar: {error}");
				return None;
			}
		};

		// In private mode the browser must revalidate every use instead of reusing a cached copy
		// after sign-out.
		let cache_control = HeaderValue::from_static(if self.settings.public_mode {
			"public, max-age=31536000, immutable"
		} else {
			"private, no-cache"
		});
		let quoted = format!("\"{etag}\"");
		let etag_value = HeaderValue::from_str(&quoted).ok()?;

		if none_match(headers, &quoted) {
			let mut response = empty(StatusCode::NOT_MODIFIED);
			response
				.headers_mut()
				.insert(header::CACHE_CONTROL, cache_control);
			response.headers_mut().insert(header::ETAG, etag_value);
			return Some(response);
		}

		let length = image.len();
		let mut response = Response::new(Body::from(image));
		let out = response.headers_mut();
		out.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/webp"));
		out.insert(header::CONTENT_LENGTH, HeaderValue::from(length));
		out.insert(header::CACHE_CONTROL, cache_control);
		out.insert(header::ETAG, etag_value);
		Some(response)
	}

	/// A remote `/_image` transform: the cached result, or one shared run of fetch, transform and
	/// store.
	async fn transform(&self, transform: &RemoteTransform, headers: &HeaderMap) -> Response<Body> {
		let image = if let Some(hit) = self.cache.get(&transform.key).await {
			Ok(Some(Image {
				bytes: hit.bytes,
				format: hit.format,
				etag: hit.etag,
			}))
		} else {
			let work = Produce {
				cache: Arc::clone(&self.cache),
				upstream: Arc::clone(&self.upstream),
				cpu: Arc::clone(&self.cpu),
				transform: transform.clone(),
			};

			self.flights
				.run(&transform.key, move || work.run())
				.await
				.unwrap_or_else(|| Err("the transform panicked".to_owned()))
		};

		let image = match image {
			Ok(Some(image)) => image,
			Ok(None) => return text(StatusCode::NOT_FOUND, "Not Found"),
			Err(error) => {
				eprintln!("Could not process image request: {error}");
				return text(StatusCode::INTERNAL_SERVER_ERROR, "Internal Server Error");
			}
		};

		let Ok(content_type) = HeaderValue::from_str(&format!("image/{}", image.format)) else {
			return text(StatusCode::INTERNAL_SERVER_ERROR, "Internal Server Error");
		};
		let Ok(etag) = HeaderValue::from_str(&image.etag) else {
			return text(StatusCode::INTERNAL_SERVER_ERROR, "Internal Server Error");
		};

		let cache_control = HeaderValue::from_static("public, max-age=31536000");

		if none_match(headers, &image.etag) {
			let mut response = empty(StatusCode::NOT_MODIFIED);
			response
				.headers_mut()
				.insert(header::CACHE_CONTROL, cache_control);
			response.headers_mut().insert(header::ETAG, etag);
			return response;
		}

		let length = image.bytes.len();
		let mut response = Response::new(Body::from(image.bytes));
		let out = response.headers_mut();
		out.insert(header::CONTENT_TYPE, content_type);
		out.insert(header::CACHE_CONTROL, cache_control);
		out.insert(header::CONTENT_LENGTH, HeaderValue::from(length));
		out.insert(header::ETAG, etag);
		response
	}
}

/// `mediaRoute`'s headers on the Invidious image routes (and `invidiousRoute`'s
/// `Access-Control-Allow-Origin`).
fn media_cors(mut response: Response<Body>) -> Response<Body> {
	let headers = response.headers_mut();
	headers.insert(
		header::ACCESS_CONTROL_ALLOW_ORIGIN,
		HeaderValue::from_static("*"),
	);
	headers.insert(
		header::ACCESS_CONTROL_EXPOSE_HEADERS,
		HeaderValue::from_static("Content-Length, Content-Range, Accept-Ranges"),
	);
	response
}

/// One transform's work, owned so it can outlive the request that started it.
struct Produce {
	cache: Arc<ImageCache>,
	upstream: Arc<dyn ImageUpstream>,
	cpu: Arc<Semaphore>,
	transform: RemoteTransform,
}

impl Produce {
	/// `load` in `createImageResolver`: the cache again (another run may have just stored it), then
	/// fetch, transform and store.
	async fn run(self) -> Transformed {
		if let Some(hit) = self.cache.get(&self.transform.key).await {
			return Ok(Some(Image {
				bytes: hit.bytes,
				format: hit.format,
				etag: hit.etag,
			}));
		}

		let Some(source) = self.fetch().await else {
			return Ok(None);
		};
		let source = read_body(source.body, MAX_SOURCE_BYTES)
			.await
			.map_err(|error| error.to_string())?;

		let produced = {
			let _permit = self
				.cpu
				.acquire()
				.await
				.map_err(|error| error.to_string())?;
			let (width, height) = (self.transform.width, self.transform.height);

			tokio::task::spawn_blocking(move || pipeline::transform(&source, width, height))
				.await
				.map_err(|error| error.to_string())?
				.map_err(|error| error.to_string())?
		};

		let image = Image {
			etag: etag_of(&produced.bytes),
			bytes: produced.bytes,
			format: produced.format.to_owned(),
		};

		// A full or read-only disk must not turn a finished transform into a 500: serve it uncached.
		if let Err(error) = self
			.cache
			.put(
				&self.transform.key,
				image.bytes.clone(),
				&image.format,
				Arc::clone(&image.etag),
			)
			.await
		{
			eprintln!("[image] cache write failed: {error}");
		}

		Ok(Some(image))
	}

	/// `fetchWithRedirects`, then `upstream.ok` and `isRemoteAllowed(upstream.url)`: `None` for
	/// anything that isn't a successful answer from an allowed host.
	async fn fetch(&self) -> Option<UpstreamResponse> {
		let mut url = self.transform.src.clone();

		for _ in 0..REDIRECT_LIMIT {
			let response = self.upstream.get(&url).await.ok()?;

			if matches!(response.status.as_u16(), 301 | 302 | 303 | 307 | 308) {
				let location = response.headers.get(header::LOCATION)?.to_str().ok()?;
				let target = url.join(location).ok()?;

				if !is_remote_allowed(&target) {
					return None;
				}

				url = target;
				continue;
			}

			return response.status.is_success().then_some(response);
		}

		None
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
		pairs
			.iter()
			.map(|(name, value)| {
				(
					HeaderName::from_bytes(name.as_bytes()).unwrap_or_else(|e| panic!("{e}")),
					HeaderValue::from_str(value).unwrap_or_else(|e| panic!("{e}")),
				)
			})
			.collect()
	}

	#[test]
	fn if_none_match_follows_the_avatar_route() {
		let etag = "\"0123456789abcdef\"";
		assert!(none_match(&headers(&[("if-none-match", etag)]), etag));
		assert!(none_match(
			&headers(&[("if-none-match", "W/\"0123456789abcdef\"")]),
			etag
		));
		assert!(none_match(
			&headers(&[("if-none-match", "\"other\", \"0123456789abcdef\"")]),
			etag
		));
		assert!(none_match(&headers(&[("if-none-match", "*")]), etag));
		assert!(!none_match(
			&headers(&[("if-none-match", "\"other\"")]),
			etag
		));
		assert!(!none_match(&headers(&[]), etag));
	}

	#[test]
	fn csp_upgrade_matches_the_middleware() {
		assert_eq!(
			upgrade_insecure_requests("default-src 'none'; sandbox").as_deref(),
			Some("default-src 'none'; sandbox; upgrade-insecure-requests")
		);
		assert_eq!(
			upgrade_insecure_requests("default-src 'none'; upgrade-insecure-requests"),
			None
		);
		assert_eq!(upgrade_insecure_requests(" ; "), None);
	}

	#[test]
	fn compat_credentials() {
		assert!(carries_compat_credentials(&headers(&[(
			"authorization",
			"Bearer x"
		)])));
		assert!(carries_compat_credentials(&headers(&[(
			"cookie",
			"a=1; SID=svt_x"
		)])));
		assert!(!carries_compat_credentials(&headers(&[(
			"cookie",
			"at=jwt; SIDE=1"
		)])));
	}
}
