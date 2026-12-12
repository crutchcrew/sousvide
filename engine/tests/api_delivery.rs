//! Delivering a write's invalidations to Bun (`sousvide_engine::api::delivery`): in chunks under
//! Bun's body cap, retried after a failed first attempt, one refused event not holding back the
//! rest, and delivered even when the client leaves mid-handler. Against a fake Bun on an ephemeral
//! loopback port that refuses as Bun does (413 past 64 KiB) or as a test scripts it.

use std::convert::Infallible;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::body::Body;
use bytes::Bytes;
use http::{Method, Request, Response, StatusCode};
use http_body_util::BodyExt as _;
use hyper::body::Incoming;
use hyper_util::rt::TokioIo;
use sousvide_engine::api::{Api, Invalidation, Outcome, Reply, Route, Setup, Undelivered};
use sousvide_engine::auth::session_store::SqliteSessionStore;
use sousvide_engine::db::Database;
use sousvide_engine::media::ChildLink;
use sousvide_engine::media::config::MediaConfig;
use tokio::sync::Notify;

const SECRET: &str = "api-delivery-test-engine-secret";

/// Bun's `MAX_BODY_BYTES` for its internal endpoints.
const BUN_MAX_BODY: usize = 64 * 1024;

#[derive(Default)]
struct FakeBun {
	/// Invalidation posts still to answer 503.
	refuse: AtomicUsize,
	/// Every invalidation body Bun took, with its size.
	taken: Mutex<Vec<(usize, serde_json::Value)>>,
	/// Invalidation posts answered, whatever the answer.
	posts: AtomicUsize,
}

impl FakeBun {
	/// The events Bun applied, in order.
	fn events(&self) -> Vec<serde_json::Value> {
		self.taken
			.lock()
			.unwrap_or_else(PoisonError::into_inner)
			.iter()
			.flat_map(|(_, body)| body["events"].as_array().cloned().unwrap_or_default())
			.collect()
	}

	fn has(&self, field: &str, value: &str) -> bool {
		self.events().iter().any(|event| event[field] == value)
	}

	fn answer(&self, body: &Bytes) -> StatusCode {
		self.posts.fetch_add(1, Ordering::SeqCst);

		if body.len() > BUN_MAX_BODY {
			return StatusCode::PAYLOAD_TOO_LARGE;
		}

		if self
			.refuse
			.try_update(Ordering::SeqCst, Ordering::SeqCst, |left| {
				left.checked_sub(1)
			})
			.is_ok()
		{
			return StatusCode::SERVICE_UNAVAILABLE;
		}

		let Ok(parsed) = serde_json::from_slice::<serde_json::Value>(body) else {
			return StatusCode::BAD_REQUEST;
		};

		// An event this Bun refuses (as it refuses a kind it doesn't know): the 400, and none of the
		// body applied
		if parsed["events"]
			.as_array()
			.is_some_and(|events| events.iter().any(|event| event["key"] == "refused"))
		{
			return StatusCode::BAD_REQUEST;
		}

		self.taken
			.lock()
			.unwrap_or_else(PoisonError::into_inner)
			.push((body.len(), parsed));
		StatusCode::NO_CONTENT
	}
}

/// A fake Bun on an ephemeral port: its port and its record.
async fn fake_bun() -> (u16, Arc<FakeBun>) {
	let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	let port = listener.local_addr().map_or(0, |address| address.port());
	let bun = Arc::new(FakeBun::default());
	let serving = Arc::clone(&bun);

	tokio::spawn(async move {
		loop {
			let Ok((stream, _)) = listener.accept().await else {
				continue;
			};
			let bun = Arc::clone(&serving);
			let service = hyper::service::service_fn(move |request: Request<Incoming>| {
				let bun = Arc::clone(&bun);
				async move {
					let body = request
						.into_body()
						.collect()
						.await
						.map_or_else(|_| Bytes::new(), http_body_util::Collected::to_bytes);
					let mut response = Response::new(Body::empty());
					*response.status_mut() = bun.answer(&body);

					Ok::<_, Infallible>(response)
				}
			});
			tokio::spawn(async move {
				let _ = hyper::server::conn::http1::Builder::new()
					.serve_connection(TokioIo::new(stream), service)
					.await;
			});
		}
	});

	(port, bun)
}

fn config(dir: &Path) -> MediaConfig {
	let env = |name: &str| match name {
		"SOUSVIDE_ACCESS" => Some("public".to_owned()),
		"SOUSVIDE_AUTH_SECRETS" => Some("api-test-auth-secret-0123456789abcdef".to_owned()),
		"SOUSVIDE_DATABASE_PATH" => Some(dir.join("none.db").display().to_string()),
		_ => None,
	};

	MediaConfig::from_env(env, dir, false).unwrap_or_else(|e| panic!("{e}"))
}

type Counted = Arc<Mutex<Vec<(Undelivered, u32)>>>;

fn api(port: u16, routes: Vec<Route>) -> (Api, Counted) {
	let dir = std::env::temp_dir().join(format!("sousvide-api-delivery-test-{port}"));
	let config = config(&dir);
	let database = Database::new(config.database_path.clone());
	let counted: Counted = Arc::default();
	let counting = Arc::clone(&counted);

	let api = Api::with_routes(
		Setup {
			config,
			store: Arc::new(SqliteSessionStore::new(database.clone())),
			database,
			child: ChildLink {
				port,
				secret: SECRET.to_owned(),
				socket: None,
			},
			features: &[],
			observer: None,
			deliveries: Some(Box::new(move |outcome, count| {
				counting
					.lock()
					.unwrap_or_else(PoisonError::into_inner)
					.push((outcome, count));
			})),
		},
		routes,
	)
	.unwrap_or_else(|e| panic!("{e}"));

	(api, counted)
}

/// A route answering 204 with `events` to send.
fn writes(path: &'static str, events: Vec<Invalidation>) -> Route {
	Route::new(Method::POST, path, path, move |_call| {
		let events = events.clone();
		async move {
			Ok(events
				.into_iter()
				.fold(Reply::no_content(), Reply::invalidate))
		}
	})
}

fn cached(key: &str) -> Invalidation {
	Invalidation::Cached {
		key: key.to_owned(),
	}
}

fn revoked(session_id: String) -> Invalidation {
	Invalidation::SessionRevoked {
		session_id,
		revoked_at: 1_800_000_000_000,
	}
}

fn request(path: &str) -> Request<Body> {
	Request::builder()
		.method(Method::POST)
		.uri(path)
		.header("host", "api.test")
		.header("origin", "http://api.test")
		.body(Body::empty())
		.unwrap_or_else(|e| panic!("{e}"))
}

async fn status(api: &Api, path: &str) -> StatusCode {
	match api.handle(request(path), "127.0.0.1", "http").await {
		Outcome::Response(response) => response.status(),
		Outcome::Forward(_) => panic!("expected an answer, got a forward"),
	}
}

/// Waits up to five seconds for `done`.
async fn eventually(what: &str, done: impl Fn() -> bool) {
	for _ in 0..100 {
		if done() {
			return;
		}

		tokio::time::sleep(Duration::from_millis(50)).await;
	}

	panic!("never happened: {what}");
}

#[tokio::test]
async fn a_large_revocation_reaches_bun_in_bodies_under_its_cap() {
	let (port, bun) = fake_bun().await;
	let sessions: Vec<Invalidation> = (0..800).map(|n| revoked(format!("{n:022}"))).collect();
	let (api, counted) = api(port, vec![writes("/api/test/sign-out-all", sessions)]);

	assert_eq!(
		status(&api, "/api/test/sign-out-all").await,
		StatusCode::NO_CONTENT
	);

	// Every event, before the answer, none of them refused for size
	let events = bun.events();
	assert_eq!(events.len(), 800);
	assert_eq!(events[799]["sessionId"], format!("{:022}", 799));
	let taken = bun.taken.lock().unwrap_or_else(PoisonError::into_inner);
	assert!(taken.len() > 1);
	assert!(taken.iter().all(|(size, _)| *size <= BUN_MAX_BODY));
	assert!(
		counted
			.lock()
			.unwrap_or_else(PoisonError::into_inner)
			.is_empty()
	);
}

#[tokio::test]
async fn a_failed_invalidation_is_retried_until_bun_takes_it() {
	let (port, bun) = fake_bun().await;
	let (api, counted) = api(
		port,
		vec![writes(
			"/api/test/sign-out",
			vec![revoked("s-retried".to_owned()), cached("k-retried")],
		)],
	);
	bun.refuse.store(2, Ordering::SeqCst);

	// The answer doesn't wait for the retries
	assert_eq!(
		status(&api, "/api/test/sign-out").await,
		StatusCode::NO_CONTENT
	);
	assert!(!bun.has("sessionId", "s-retried"));

	eventually("the retry delivers both events", || {
		bun.has("sessionId", "s-retried") && bun.has("key", "k-retried")
	})
	.await;

	assert_eq!(
		*counted.lock().unwrap_or_else(PoisonError::into_inner),
		[(Undelivered::Retrying, 2), (Undelivered::Recovered, 2)]
	);
}

#[tokio::test]
async fn one_event_bun_refuses_does_not_hold_back_the_others() {
	let (port, bun) = fake_bun().await;
	let (api, counted) = api(
		port,
		vec![writes(
			"/api/test/mixed",
			vec![cached("refused"), revoked("s-mixed".to_owned())],
		)],
	);

	// The revocation is applied before the answer; the refused event waits for a retry
	assert_eq!(
		status(&api, "/api/test/mixed").await,
		StatusCode::NO_CONTENT
	);
	assert!(bun.has("sessionId", "s-mixed"));
	assert!(!bun.has("key", "refused"));
	assert_eq!(
		*counted.lock().unwrap_or_else(PoisonError::into_inner),
		[(Undelivered::Retrying, 1)]
	);
}

#[tokio::test]
async fn an_event_that_asks_bun_to_act_is_not_sent_twice() {
	let (port, bun) = fake_bun().await;
	let (api, counted) = api(
		port,
		vec![writes(
			"/api/test/cancel",
			vec![Invalidation::CancelWarming {
				user_id: "u1".to_owned(),
			}],
		)],
	);
	bun.refuse.store(1, Ordering::SeqCst);

	assert_eq!(
		status(&api, "/api/test/cancel").await,
		StatusCode::NO_CONTENT
	);
	tokio::time::sleep(Duration::from_millis(700)).await;

	assert_eq!(bun.posts.load(Ordering::SeqCst), 1);
	assert_eq!(
		*counted.lock().unwrap_or_else(PoisonError::into_inner),
		[(Undelivered::Abandoned, 1)]
	);
}

#[tokio::test]
async fn a_client_that_leaves_mid_handler_does_not_stop_the_invalidation() {
	let (port, bun) = fake_bun().await;
	let started = Arc::new(Notify::new());
	let go = Arc::new(Notify::new());
	let route = {
		let (started, go) = (Arc::clone(&started), Arc::clone(&go));
		Route::new(
			Method::POST,
			"/api/test/slow",
			"/api/test/slow",
			move |_call| {
				let (started, go) = (Arc::clone(&started), Arc::clone(&go));
				async move {
					started.notify_one();
					// The commit would be here; the client leaves before the handler returns
					go.notified().await;
					Ok(Reply::no_content().invalidate(revoked("s-left".to_owned())))
				}
			},
		)
	};
	let (api, _) = api(port, vec![route]);

	let mut answering = Box::pin(api.handle(request("/api/test/slow"), "127.0.0.1", "http"));
	tokio::select! {
		_ = &mut answering => panic!("answered before the handler finished"),
		() = started.notified() => {}
	}
	// An HTTP/2 reset: the connection drops the request's future
	drop(answering);
	go.notify_one();

	eventually("the invalidation of the abandoned request", || {
		bun.has("sessionId", "s-left")
	})
	.await;
}
