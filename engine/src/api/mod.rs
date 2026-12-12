//! The JSON API routes the engine answers itself (M3), one `api:<area>` feature per area.
//!
//! # How a request flows
//!
//! [`Api::handle`] runs for every request before the catch-all proxy. A request the route table
//! ([`router`]) doesn't match exactly goes to Bun untouched. A matched one runs `middleware.ts`'s
//! steps in its order, then the route's, and every step that the engine can't decide exactly as
//! Bun would hands the request to Bun instead ([`Outcome::Forward`]), where the unchanged TS route
//! answers it:
//!
//! 1. A cross-site navigation with `next` (`foreignPairCodeRedirect`): Bun.
//! 2. CSRF ([`gate::csrf_failure`], with the middleware's exemptions): the 403, answered here.
//! 3. Identity ([`identity`]): cookie, bearer or Invidious API token, through the shared session
//!    store. A refresh cookie next to an expired access cookie, Basic credentials, the legacy
//!    `session` cookie, missing secrets or an unreadable database: Bun.
//! 4. The anonymous gate ([`gate::anonymous_gate`]): the private instance's 401/403, answered here;
//!    an anonymous request that would spend the pages' anonymous budget: Bun.
//! 5. The route's access ([`router::Access`]): 401 `UNAUTHENTICATED`, 403 `FORBIDDEN`.
//! 6. The route's limit ([`limits`]): spent here for an engine-owned bucket, in Bun (one line on its
//!    limits socket, [`bun_socket`]) for a Bun-owned one; 429 `RATE_LIMITED` with `Retry-After`. Bun
//!    unreachable: Bun. A request handed to Bun after that names the keys spent for it
//!    ([`limits::SPENT_HEADER`]), so Bun's route doesn't spend them again.
//! 7. The handler, with a [`Call`]. Its `Err(HttpError)` is the JSON error; a database error is the
//!    500 `INTERNAL_ERROR`.
//! 8. The [`Invalidation`]s the reply carries are posted to Bun ([`invalidate`]), in chunks under
//!    Bun's body cap; what Bun didn't take is retried in the background ([`delivery`]).
//! 9. `no-store` for a `noStore` route, then the middleware's headers and gzip ([`finish`]).
//!
//! Steps 1–8 run in a task of their own, which [`Api::handle`] awaits: a client that leaves (an
//! HTTP/2 reset drops the request's future) can't stop a handler between its commit and its
//! invalidations, nor halfway through a limit spend. The engine answers or forwards as before; only
//! the work no longer depends on someone waiting for it.
//!
//! The request metrics (`sousvide_http_requests_total`, `…_duration_seconds`) use the Astro route
//! pattern as the `route` label, as the middleware does.
//!
//! # Adding an area
//!
//! See `engine/README.md`, "The API routes": a module in [`areas`] with its routes and handlers, a
//! line in [`areas::AREAS`], its `api:<area>` feature in the binary's `ENGINE_FEATURES`, a
//! differential script in `bench/contract/scripts/` and a bench case.

pub mod areas;
pub mod body;
pub mod bun_socket;
pub mod call;
pub mod delivery;
pub mod error;
pub mod gate;
pub mod invalidate;
pub mod json;
pub mod limits;
pub mod params;
pub mod reply;
pub mod router;
pub mod urls;

mod finish;
mod identity;

use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use axum::body::Body;
use bytes::Bytes;
use http::header::{self, HeaderMap, HeaderValue};
use http::request::Parts;
use http::{Method, Request, Response, StatusCode};
use http_body_util::BodyExt as _;
use url::Url;

pub use self::call::Call;
pub use self::delivery::{DeliveryObserver, Undelivered};
pub use self::error::HttpError;
pub use self::invalidate::Invalidation;
pub use self::reply::Reply;
pub use self::router::{Access, Route};

use self::bun_socket::{LimitSocket, SocketError};
use self::delivery::{Deliveries, Failure};
use self::gate::{Gate, Instance};
use self::limits::{KeyedCheck, Owner, Owners, RouteLimit};
use self::router::Router;
use crate::auth::access::AccessVerifier;
use crate::auth::identity::IdentityResolver;
use crate::auth::media_url::MediaUrls;
use crate::auth::secrets::AuthSecrets;
use crate::auth::session_store::SqliteSessionStore;
use crate::db::Database;
use crate::limits::rate::RateLimiter;
use crate::media::config::MediaConfig;
use crate::media::{ChildLink, RequestObserver};
use crate::upstream::client::{UpstreamClient, UpstreamError};

/// How long the engine waits for Bun's internal endpoints (limits, invalidation).
const BUN_DEADLINE: Duration = Duration::from_secs(2);

/// Why a post to Bun failed, and whether the request may have reached it.
struct PostFailure {
	reached: bool,
	error: String,
}

/// Why Bun gave no answer to a spend.
enum Unanswered {
	/// Bun never took the checks (not listening, refused them): nothing was spent.
	Nothing,
	/// The checks reached Bun, which may have spent them (a timeout, a connection lost after the
	/// write).
	Maybe,
}

/// What an API request comes to.
pub enum Outcome {
	/// The engine's answer.
	Response(Response<Body>),
	/// The request, untouched, for Bun to answer.
	Forward(Request<Body>),
}

/// The keys derived from the auth secrets, loaded once they exist (Bun writes the `auth-secret`
/// file on its first boot).
pub(crate) struct Keys {
	resolver: Arc<IdentityResolver>,
	urls: MediaUrls,
}

/// State the routes share.
pub(crate) struct Shared {
	config: MediaConfig,
	database: Database,
	store: Arc<SqliteSessionStore>,
	keys: OnceLock<Arc<Keys>>,
	limiter: RateLimiter,
	owners: Owners,
	bun: BunLink,
	router: Router,
	observer: Option<RequestObserver>,
	deliveries: Deliveries,
}

/// What [`Api::with_routes`] needs besides the routes.
pub struct Setup<'a> {
	pub config: MediaConfig,
	pub database: Database,
	pub store: Arc<SqliteSessionStore>,
	pub child: ChildLink,
	/// The engine's features (`SOUSVIDE_ENGINE_FEATURES`), for the limits' owners.
	pub features: &'a [String],
	pub observer: Option<RequestObserver>,
	/// Counts invalidations Bun didn't take at once ([`Undelivered`]).
	pub deliveries: Option<DeliveryObserver>,
}

/// The API routes of the enabled areas.
pub struct Api {
	shared: Arc<Shared>,
}

impl std::fmt::Debug for Api {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("Api")
			.field("routes", &self.shared.router.routes().len())
			.finish_non_exhaustive()
	}
}

impl Api {
	/// The routes of the areas among `features` (`api:<area>`), or `None` when none is enabled.
	/// `config` is read like the media routes read it (`SOUSVIDE_ACCESS`, the Invidious API switch,
	/// the auth secrets, the trusted proxies, the public origin); `store` is the session store the
	/// media routes share.
	pub fn new(
		config: MediaConfig,
		database: Database,
		store: Arc<SqliteSessionStore>,
		child: ChildLink,
		features: &[String],
		observer: Option<RequestObserver>,
		deliveries: Option<DeliveryObserver>,
	) -> Result<Option<Self>, String> {
		let routes = areas::routes(features, config.invidious_api);

		if routes.is_empty() {
			return Ok(None);
		}

		Self::with_routes(
			Setup {
				config,
				database,
				store,
				child,
				features,
				observer,
				deliveries,
			},
			routes,
		)
		.map(Some)
	}

	/// The API with exactly `routes`, whatever the features (tests, and areas under construction).
	/// `setup.features` still decides who owns each limit bucket.
	pub fn with_routes(setup: Setup<'_>, routes: Vec<Route>) -> Result<Self, String> {
		Ok(Self {
			shared: Arc::new(Shared {
				owners: Owners::new(setup.features),
				limiter: RateLimiter::new(crate::unix_ms()),
				bun: BunLink::new(setup.child)?,
				router: Router::new(routes),
				keys: OnceLock::new(),
				store: setup.store,
				database: setup.database,
				config: setup.config,
				observer: setup.observer,
				deliveries: Deliveries::new(setup.deliveries),
			}),
		})
	}

	/// The routes the engine answers.
	#[must_use]
	pub fn routes(&self) -> &[Route] {
		self.shared.router.routes()
	}

	/// Answers an API request, or gives it back for Bun. `peer` is the socket's address as Node
	/// prints it; `proto` is the listener's scheme.
	pub async fn handle(&self, request: Request<Body>, peer: &str, proto: &str) -> Outcome {
		let Some((route, params)) = self
			.shared
			.router
			.find(request.method(), request.uri().path())
		else {
			return Outcome::Forward(request);
		};

		let route = route.clone();
		let started = Instant::now();
		let method = request.method().clone();
		let path = request.uri().path().to_owned();
		let shared = Arc::clone(&self.shared);
		let (peer, proto) = (peer.to_owned(), proto.to_owned());
		let serving = route.clone();

		// The request's work is the task's, not the connection's: see the module docs
		let outcome =
			tokio::spawn(
				async move { shared.serve(&serving, params, request, &peer, &proto).await },
			)
			.await
			.unwrap_or_else(|failure| {
				// A handler that panicked: the 500, as Bun answers a route that throws
				let reply = Reply::from(HttpError::internal(format!("{} {failure}", route.astro)));

				Outcome::Response(finish::route_response(
					reply,
					&finish::Request {
						method: &method,
						path: &path,
						headers: &HeaderMap::new(),
						signed_in: false,
						invidious_api: self.shared.config.invidious_api,
					},
				))
			});

		if let (Outcome::Response(response), Some(observer)) = (&outcome, &self.shared.observer) {
			observer(
				route.astro,
				method.as_str(),
				response.status().as_u16(),
				started.elapsed().as_secs_f64(),
			);
		}

		outcome
	}
}

impl Shared {
	fn instance(&self) -> Instance {
		Instance {
			public_mode: self.config.public_mode,
			invidious_api: self.config.invidious_api,
		}
	}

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
			resolver: Arc::new(IdentityResolver::new(
				AccessVerifier::new(&secrets),
				self.config.https,
				self.config.invidious_api,
			)),
			urls: MediaUrls::new(&secrets),
		});
		let _ = self.keys.set(keys);
		self.keys.get().cloned()
	}

	/// The middleware, then the route. See the module docs for the order.
	async fn serve(
		self: Arc<Self>,
		route: &Route,
		params: Vec<(&'static str, String)>,
		request: Request<Body>,
		peer: &str,
		proto: &str,
	) -> Outcome {
		let (parts, body) = request.into_parts();
		let forward = |parts: Parts, body: Body| Outcome::Forward(Request::from_parts(parts, body));
		let path = parts.uri.path().to_owned();
		let invidious = self.config.invidious_api;

		if gate::pair_code_edge(&parts.method, &parts.uri, &parts.headers) {
			return forward(parts, body);
		}

		let origin = gate::site_origin(
			self.config.public_origin.as_deref(),
			&parts.headers,
			&parts.uri,
			proto,
		);

		if !gate::csrf_exempt(&parts.method, &path, &parts.headers, invidious)
			&& let Some(message) =
				gate::csrf_failure(&parts.method, &parts.headers, origin.as_deref())
		{
			return Outcome::Response(finish::on_request(gate::csrf_response(message), &path));
		}

		let Some(keys) = self.keys() else {
			return forward(parts, body);
		};

		let Some(identity) = identity::resolve(&keys.resolver, &self.store, &parts).await else {
			return forward(parts, body);
		};

		match gate::anonymous_gate(&parts.method, &path, identity.is_some(), self.instance()) {
			Gate::Pass => {}
			Gate::Forward => return forward(parts, body),
			Gate::Refuse(refusal) => {
				let response = gate::refusal_response(refusal, &path, &parts.headers, invidious);
				return Outcome::Response(finish::on_request(response, &path));
			}
		}

		let client_ip = self.config.trust_proxy.client_ip(
			peer,
			crate::js::header(&parts.headers, "x-forwarded-for").as_deref(),
		);
		let user_id = identity.as_ref().map(|identity| identity.user.id.clone());

		let early = match (route.access, &identity) {
			(Access::User | Access::Admin, None) => Some(HttpError::unauthenticated()),
			(Access::Admin, Some(identity))
				if identity.user.role != crate::auth::store::Role::Admin =>
			{
				Some(HttpError::forbidden())
			}
			_ => None,
		};

		let limit = route.limit.as_ref();
		let (early, spent) = match early {
			Some(error) => (Some(error), Vec::new()),
			None => match self
				.route_limit(limit, user_id.as_deref(), &client_ip)
				.await
			{
				Some(step) => step,
				None => return forward(parts, body),
			},
		};

		let signed_in = identity.is_some();
		let request_headers = parts.headers.clone();
		let method = parts.method.clone();

		let mut reply = if let Some(error) = early {
			Reply::from(error)
		} else {
			let call = Call {
				shared: Arc::clone(&self),
				keys,
				parts,
				body,
				read_body: None,
				spent: call::SpentKeys::new(spent),
				params,
				identity,
				origin: origin.unwrap_or_default(),
				client_ip,
				now_ms: crate::unix_ms(),
			};

			(route.handler)(call).await.unwrap_or_else(Reply::from)
		};

		// Before a forward too: whatever the handler committed, Bun must hear of
		self.deliver(std::mem::take(&mut reply.invalidations)).await;

		if let Some(request) = reply.forward.take() {
			return Outcome::Forward(request);
		}

		if route.no_store {
			reply
				.headers
				.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
		}

		Outcome::Response(finish::route_response(
			reply,
			&finish::Request {
				method: &method,
				path: &path,
				headers: &request_headers,
				signed_in,
				invidious_api: invidious,
			},
		))
	}

	/// The route's limit (step 6): its 429 or none, and the keys spent in Bun; `None` when Bun owns
	/// the bucket and can't answer, so Bun takes the request.
	async fn route_limit(
		&self,
		limit: Option<&RouteLimit>,
		user_id: Option<&str>,
		client_ip: &str,
	) -> Option<(Option<HttpError>, Vec<String>)> {
		let Some(limit) = limit else {
			return Some((None, Vec::new()));
		};

		match self.spend(limit, user_id, client_ip).await {
			Spent::Allowed(keys) => Some((None, keys)),
			Spent::Limited(retry_after) => {
				Some((Some(HttpError::rate_limited(retry_after)), Vec::new()))
			}
			Spent::Unavailable => None,
			Spent::Indeterminate => Some((Some(HttpError::busy()), Vec::new())),
		}
	}

	/// Spends `limit` for the request, in whichever process owns its bucket.
	pub(crate) async fn spend(
		&self,
		limit: &RouteLimit,
		user_id: Option<&str>,
		client_ip: &str,
	) -> Spent {
		let Some(rule) = limit.rule() else {
			eprintln!("[engine] no limit rule named {}", limit.bucket);
			return Spent::Unavailable;
		};

		let checks = limit.checks(user_id, client_ip);

		match self.owners.owner(limit.name()) {
			Owner::Engine => {
				let borrowed: Vec<(&str, _, &str)> = checks
					.iter()
					.map(|(key, group)| (key.as_str(), rule, group.as_str()))
					.collect();

				match self.limiter.check(&borrowed, crate::unix_ms()) {
					None => Spent::Allowed(Vec::new()),
					Some(retry_after) => Spent::Limited(retry_after),
				}
			}
			Owner::Bun => match self.bun.spend(limit, &checks).await {
				Ok(None) => Spent::Allowed(checks.into_iter().map(|(key, _)| key).collect()),
				Ok(Some(retry_after)) => Spent::Limited(retry_after),
				Err(Unanswered::Nothing) => Spent::Unavailable,
				Err(Unanswered::Maybe) => Spent::Indeterminate,
			},
		}
	}
}

impl Shared {
	/// Spends `checks` as one `checkLimits` call, in whichever process owns the bucket named
	/// `owner` (its [`limits::SPENDERS`] row): the handler-built keys of sign-in and invitations.
	pub(crate) async fn spend_keyed(&self, owner: &str, checks: &[KeyedCheck]) -> Spent {
		let mut rules = Vec::with_capacity(checks.len());

		for check in checks {
			let Some(rule) = limits::rule_named(check.rule) else {
				eprintln!("[engine] no limit rule named {}", check.rule);
				return Spent::Unavailable;
			};

			rules.push((check.key.as_str(), rule, check.group.as_str()));
		}

		match self.owners.owner(owner) {
			Owner::Engine => match self.limiter.check(&rules, crate::unix_ms()) {
				None => Spent::Allowed(Vec::new()),
				Some(retry_after) => Spent::Limited(retry_after),
			},
			Owner::Bun => match self.bun.spend_body(limits::bun_request_keyed(checks)).await {
				Ok(None) => Spent::Allowed(checks.iter().map(|check| check.key.clone()).collect()),
				Ok(Some(retry_after)) => Spent::Limited(retry_after),
				Err(Unanswered::Nothing) => Spent::Unavailable,
				Err(Unanswered::Maybe) => Spent::Indeterminate,
			},
		}
	}

	/// Posts JSON to one of Bun's internal endpoints (`/api/engine/*`), with the per-boot secret.
	pub(crate) async fn bun_post(
		&self,
		path: &str,
		body: String,
	) -> Result<(StatusCode, Bytes), String> {
		self.bun.post(path, body).await
	}
}

pub(crate) enum Spent {
	/// Go ahead; the keys spent in Bun, which a forward of this request names
	/// ([`limits::SpentInBun`]).
	Allowed(Vec<String>),
	Limited(u64),
	/// Bun owns the bucket and can't answer: Bun answers the request itself.
	Unavailable,
	/// Bun may have spent the bucket without answering: the request gets a 503, since handing it
	/// to Bun would count it again.
	Indeterminate,
}

/// The engine's calls to Bun's internal endpoints (`/api/engine/*`), which answer only requests
/// carrying the per-boot secret.
struct BunLink {
	client: UpstreamClient,
	/// Bun's limits socket, when the engine made one for it.
	socket: Option<LimitSocket>,
	child: ChildLink,
}

impl BunLink {
	fn new(child: ChildLink) -> Result<Self, String> {
		Ok(Self {
			client: UpstreamClient::new(None)?,
			socket: child
				.socket
				.clone()
				.map(|path| LimitSocket::new(path, child.secret.clone())),
			child,
		})
	}

	/// Posts JSON to `path` on Bun; the status and body, or why not.
	async fn post(&self, path: &str, body: String) -> Result<(StatusCode, Bytes), String> {
		self.exchange(path, body)
			.await
			.map_err(|failure| failure.error)
	}

	/// [`post`](Self::post), saying whether a failed request may have reached Bun.
	async fn exchange(&self, path: &str, body: String) -> Result<(StatusCode, Bytes), PostFailure> {
		let unsent = |error: String| PostFailure {
			reached: false,
			error,
		};
		let url = Url::parse(&format!("http://127.0.0.1:{}{path}", self.child.port))
			.map_err(|error| unsent(error.to_string()))?;
		let mut headers = HeaderMap::new();
		headers.insert(
			"x-sousvide-engine",
			HeaderValue::from_str(&self.child.secret).map_err(|error| unsent(error.to_string()))?,
		);
		headers.insert("x-sousvide-probe", HeaderValue::from_static("1"));
		headers.insert("sec-fetch-site", HeaderValue::from_static("same-origin"));
		headers.insert(
			header::CONTENT_TYPE,
			HeaderValue::from_static("application/json"),
		);

		let exchange = async {
			let response = self
				.client
				.send(Method::POST, &url, headers, Bytes::from(body))
				.await
				.map_err(|error| PostFailure {
					// Only a connection that was never made proves Bun didn't get the request
					reached: !matches!(error, UpstreamError::Connect(_)),
					error: error.to_string(),
				})?;
			let status = response.status();
			let body = response
				.into_body()
				.collect()
				.await
				.map_err(|error| PostFailure {
					reached: true,
					error: error.to_string(),
				})?
				.to_bytes();

			Ok((status, body))
		};

		tokio::time::timeout(BUN_DEADLINE, exchange)
			.await
			.map_err(|_| PostFailure {
				reached: true,
				error: String::from("timed out"),
			})?
	}

	/// Spends a Bun-owned bucket: `Ok(retry_after)` as Bun's `checkLimits` answered, or why Bun
	/// didn't answer.
	async fn spend(
		&self,
		limit: &RouteLimit,
		checks: &[(String, String)],
	) -> Result<Option<u64>, Unanswered> {
		self.spend_body(limits::bun_request(limit, checks)).await
	}

	/// Spends the checks `body` names (`{"checks":[…]}`) in Bun: on its limits socket, or over HTTP
	/// when there is none.
	async fn spend_body(&self, body: String) -> Result<Option<u64>, Unanswered> {
		if let Some(socket) = &self.socket {
			let error = match tokio::time::timeout(BUN_DEADLINE, socket.ask(&body)).await {
				Ok(Ok(answer)) => {
					return limits::socket_answer(&answer).ok_or_else(|| {
						eprintln!("[engine] the web process refused a limit check: {answer}");
						// `bad` is a line Bun couldn't read; anything else came after its checks
						if answer == "bad" {
							Unanswered::Nothing
						} else {
							Unanswered::Maybe
						}
					});
				}
				// Not listening (starting, or no socket at all): HTTP decides
				Ok(Err(SocketError::Unreachable(_))) => None,
				Ok(Err(SocketError::Indeterminate(error))) => Some(error),
				// The checks may be written, and Bun may still spend them
				Err(_) => Some(String::from("timed out")),
			};

			if let Some(error) = error {
				eprintln!("[engine] no answer to a limit check from the web process: {error}");
				return Err(Unanswered::Maybe);
			}
		}

		match self.exchange("/api/engine/limits", body).await {
			// Bun ran its checks: an answer it can't read may still have spent them
			Ok((StatusCode::OK, body)) => limits::bun_answer(&body).ok_or(Unanswered::Maybe),
			Ok((status, _)) => {
				eprintln!("[engine] the web process refused a limit check: {status}");
				// A 4xx is the secret or the body refused before any check; a 5xx may follow one
				Err(if status.is_client_error() {
					Unanswered::Nothing
				} else {
					Unanswered::Maybe
				})
			}
			Err(failure) => {
				eprintln!(
					"[engine] cannot check a limit with the web process: {}",
					failure.error
				);
				Err(if failure.reached {
					Unanswered::Maybe
				} else {
					Unanswered::Nothing
				})
			}
		}
	}

	/// Tells Bun to drop the cache entries the engine's write made stale: one body, which Bun
	/// applies whole or not at all ([`delivery`] chunks and retries).
	async fn invalidate(&self, invalidations: &[Invalidation]) -> Result<(), Failure> {
		let failure = match self
			.post(
				"/api/engine/invalidate",
				invalidate::bun_request(invalidations),
			)
			.await
		{
			Ok((StatusCode::NO_CONTENT, _)) => return Ok(()),
			Ok((status, _)) => Failure::Refused(status),
			Err(error) => Failure::Unreachable(error),
		};

		eprintln!(
			"[engine] cannot tell the web process to drop its caches ({} event(s)): {failure}",
			invalidations.len()
		);
		Err(failure)
	}
}
