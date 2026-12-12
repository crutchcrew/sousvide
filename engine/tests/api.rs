//! The API pipeline (`sousvide_engine::api`) in process, against a fake Bun on the loopback: the
//! limit call for a Bun-owned bucket, the invalidation post, a handler that hands the request to
//! Bun, and what happens when Bun can't be reached. The `api:hidden` routes themselves are checked
//! against Bun by `bench/contract`. Each test uses its own ports in 18980–18989 and 19490–19499,
//! and Bun's limits socket (`api::bun_socket`) is a fake too.

use std::convert::Infallible;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};

use axum::body::Body;
use bytes::Bytes;
use http::{Method, Request, Response, StatusCode};
use http_body_util::BodyExt as _;
use hyper::body::Incoming;
use hyper_util::rt::TokioIo;
use sousvide_engine::api::bun_socket::SocketDir;
use sousvide_engine::api::limits::{RouteLimit, SpentInBun, Subject};
use sousvide_engine::api::{Api, Call, HttpError, Invalidation, Outcome, Reply, Route, Setup};
use sousvide_engine::auth::session_store::SqliteSessionStore;
use sousvide_engine::db::Database;
use sousvide_engine::media::ChildLink;
use sousvide_engine::media::config::MediaConfig;

const SECRET: &str = "api-test-engine-secret";

/// What the fake Bun received: `path engine-header-ok body`, in order.
type Seen = Arc<Mutex<Vec<String>>>;

fn seen_lines(seen: &Seen) -> Vec<String> {
	seen.lock().unwrap_or_else(PoisonError::into_inner).clone()
}

async fn fake_bun(port: u16, retry_after: &'static str) -> Seen {
	let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	let seen: Seen = Arc::default();
	let record = Arc::clone(&seen);

	tokio::spawn(async move {
		loop {
			let Ok((stream, _)) = listener.accept().await else {
				continue;
			};
			let record = Arc::clone(&record);
			let service = hyper::service::service_fn(move |request: Request<Incoming>| {
				let record = Arc::clone(&record);
				async move {
					let path = request.uri().path().to_owned();
					let trusted = request
						.headers()
						.get("x-sousvide-engine")
						.is_some_and(|value| value == SECRET)
						&& request.headers().contains_key("x-sousvide-probe");
					let body = request
						.into_body()
						.collect()
						.await
						.map_or_else(|_| Bytes::new(), http_body_util::Collected::to_bytes);
					record
						.lock()
						.unwrap_or_else(PoisonError::into_inner)
						.push(format!(
							"{path} {trusted} {}",
							String::from_utf8_lossy(&body)
						));

					let response = match path.as_str() {
						"/api/engine/limits" => Response::new(Body::from(retry_after)),
						"/api/engine/invalidate" => {
							let mut response = Response::new(Body::empty());
							*response.status_mut() = StatusCode::NO_CONTENT;
							response
						}
						_ => Response::new(Body::from("bun")),
					};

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

	seen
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

async fn spend_progress(call: Call) -> Result<Reply, HttpError> {
	let retry = call
		.spend(RouteLimit::new("progress", Subject::User))
		.await?;

	Reply::json(&retry)
}

async fn forward_after_reading(mut call: Call) -> Result<Reply, HttpError> {
	let body = call.body_bytes(1024).await?;

	if body.as_ref() == b"bun please" {
		return Ok(call.forward());
	}

	Ok(Reply::no_content())
}

/// Spends `progress`, then hands the request to Bun, as a History write of a stub does (and as it
/// does when Bun can't spend).
async fn spend_then_forward(call: Call) -> Result<Reply, HttpError> {
	match call.spend(RouteLimit::new("progress", Subject::User)).await {
		Ok(Some(retry_after)) => Err(HttpError::rate_limited(retry_after)),
		Ok(None) | Err(_) => Ok(call.forward()),
	}
}

fn routes() -> Vec<Route> {
	vec![
		Route::new(
			Method::GET,
			"/api/test/limited",
			"/api/test/limited",
			|_call| async { Ok(Reply::no_content()) },
		)
		.limit(RouteLimit::new("progress", Subject::User))
		.no_store(),
		Route::new(
			Method::GET,
			"/api/test/spend",
			"/api/test/spend",
			spend_progress,
		),
		Route::new(
			Method::POST,
			"/api/test/write",
			"/api/test/write",
			|_call| async {
				Ok(Reply::no_content().invalidate(Invalidation::Cached {
					key: "feed:live-count:u1".to_owned(),
				}))
			},
		),
		Route::new(
			Method::POST,
			"/api/test/forward",
			"/api/test/forward",
			forward_after_reading,
		),
		Route::new(
			Method::POST,
			"/api/test/spend-then-forward",
			"/api/test/spend-then-forward",
			spend_then_forward,
		),
		Route::new(
			Method::POST,
			"/api/test/limited-then-forward",
			"/api/test/limited-then-forward",
			|call: Call| async move { Ok(call.forward()) },
		)
		.limit(RouteLimit::new("progress", Subject::User)),
	]
}

fn api(port: u16) -> Api {
	api_serving(port, &[])
}

/// The test routes, with limit owners as for an engine serving `features`.
fn api_serving(port: u16, features: &[String]) -> Api {
	api_with_socket(port, features, None)
}

/// [`api_serving`], with Bun's limits socket at `socket`.
fn api_with_socket(port: u16, features: &[String], socket: Option<&Path>) -> Api {
	let dir = std::env::temp_dir().join(format!("sousvide-api-test-{port}"));
	let config = config(&dir);
	let database = Database::new(config.database_path.clone());

	Api::with_routes(
		Setup {
			config,
			store: Arc::new(SqliteSessionStore::new(database.clone())),
			database,
			child: ChildLink {
				port,
				secret: SECRET.to_owned(),
				socket: socket.map(Path::to_path_buf),
			},
			features,
			observer: None,
			deliveries: None,
		},
		routes(),
	)
	.unwrap_or_else(|e| panic!("{e}"))
}

fn request(method: Method, path: &str, body: &'static str) -> Request<Body> {
	Request::builder()
		.method(method)
		.uri(path)
		.header("host", "api.test")
		.header("origin", "http://api.test")
		.body(Body::from(body))
		.unwrap_or_else(|e| panic!("{e}"))
}

async fn answer(outcome: Outcome) -> (StatusCode, http::HeaderMap, Bytes) {
	let Outcome::Response(response) = outcome else {
		panic!("expected an answer, got a forward");
	};
	let (parts, body) = response.into_parts();
	let bytes = body
		.collect()
		.await
		.map_or_else(|_| Bytes::new(), http_body_util::Collected::to_bytes);

	(parts.status, parts.headers, bytes)
}

#[tokio::test]
async fn a_bun_owned_limit_is_spent_in_bun_and_its_refusal_is_the_route_s_429() {
	let seen = fake_bun(18980, r#"{"retryAfter":7}"#).await;
	let api = api(18980);

	let (status, headers, body) = answer(
		api.handle(
			request(Method::GET, "/api/test/limited", ""),
			"203.0.113.5",
			"http",
		)
		.await,
	)
	.await;

	assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
	assert_eq!(
		headers.get("retry-after").map(http::HeaderValue::as_bytes),
		Some(&b"7"[..])
	);
	assert_eq!(
		headers
			.get("cache-control")
			.map(http::HeaderValue::as_bytes),
		Some(&b"no-store"[..])
	);
	assert_eq!(
		body,
		r#"{"error":{"code":"RATE_LIMITED","message":"Too many requests. Try again later"}}"#
	);
	assert_eq!(
		seen_lines(&seen),
		[
			r#"/api/engine/limits true {"checks":[["ip:203.0.113.5:progress","progress","ip:203.0.113.5"]]}"#
		]
	);

	// `Call::spend`, the in-handler form, asks the same way
	let (_, _, body) = answer(
		api.handle(
			request(Method::GET, "/api/test/spend", ""),
			"203.0.113.5",
			"http",
		)
		.await,
	)
	.await;
	assert_eq!(body, "7");
}

#[tokio::test]
async fn a_write_tells_bun_what_to_drop_before_it_answers() {
	let seen = fake_bun(18981, r#"{"retryAfter":null}"#).await;
	let api = api(18981);

	let (status, _, _) = answer(
		api.handle(
			request(Method::POST, "/api/test/write", ""),
			"127.0.0.1",
			"http",
		)
		.await,
	)
	.await;

	assert_eq!(status, StatusCode::NO_CONTENT);
	assert_eq!(
		seen_lines(&seen),
		[
			r#"/api/engine/invalidate true {"events":[{"kind":"cached","key":"feed:live-count:u1"}]}"#
		]
	);
}

#[tokio::test]
async fn a_handler_can_hand_the_request_to_bun_with_the_body_it_read() {
	let _seen = fake_bun(18982, r#"{"retryAfter":null}"#).await;
	let api = api(18982);

	let outcome = api
		.handle(
			request(Method::POST, "/api/test/forward", "bun please"),
			"127.0.0.1",
			"http",
		)
		.await;
	let Outcome::Forward(forwarded) = outcome else {
		panic!("expected a forward");
	};
	let body = forwarded
		.into_body()
		.collect()
		.await
		.map_or_else(|_| Bytes::new(), http_body_util::Collected::to_bytes);

	assert_eq!(body, "bun please");

	let (status, _, _) = answer(
		api.handle(
			request(Method::POST, "/api/test/forward", "engine"),
			"127.0.0.1",
			"http",
		)
		.await,
	)
	.await;
	assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn without_bun_a_bun_owned_limit_hands_the_request_over() {
	// Nothing listens on 18989
	let api = api(18989);
	let outcome = api
		.handle(
			request(Method::GET, "/api/test/limited", ""),
			"127.0.0.1",
			"http",
		)
		.await;

	assert!(matches!(outcome, Outcome::Forward(_)));

	// A write still answers; the failed invalidation is only logged
	let (status, _, _) = answer(
		api.handle(
			request(Method::POST, "/api/test/write", ""),
			"127.0.0.1",
			"http",
		)
		.await,
	)
	.await;
	assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn csrf_and_unknown_routes_are_settled_before_any_handler() {
	let seen = fake_bun(18983, r#"{"retryAfter":null}"#).await;
	let api = api(18983);
	let mut cross_site = request(Method::POST, "/api/test/write", "");
	cross_site.headers_mut().insert(
		"origin",
		http::HeaderValue::from_static("https://evil.example"),
	);

	let (status, _, body) = answer(api.handle(cross_site, "127.0.0.1", "http").await).await;

	assert_eq!(status, StatusCode::FORBIDDEN);
	assert_eq!(
		body,
		r#"{"error":{"code":"CSRF","message":"Cross-origin request rejected"}}"#
	);

	for (method, path) in [
		(Method::GET, "/api/test/write"),
		(Method::POST, "/api/test/write/"),
		(Method::POST, "/api/test/wr%69te"),
		(Method::GET, "/api/other"),
	] {
		let outcome = api
			.handle(request(method, path, ""), "127.0.0.1", "http")
			.await;
		assert!(matches!(outcome, Outcome::Forward(_)), "{path}");
	}

	assert_eq!(seen_lines(&seen), Vec::<String>::new());
}

#[tokio::test]
async fn a_forward_after_a_spend_in_bun_names_the_keys_it_spent() {
	let _seen = fake_bun(19490, r#"{"retryAfter":null}"#).await;
	let api = api(19490);

	// Spent by the handler, then handed over: Bun's route must not spend the key again
	let outcome = api
		.handle(
			request(Method::POST, "/api/test/spend-then-forward", ""),
			"203.0.113.5",
			"http",
		)
		.await;
	let Outcome::Forward(forwarded) = outcome else {
		panic!("expected a forward");
	};
	assert_eq!(
		forwarded.extensions().get::<SpentInBun>(),
		Some(&SpentInBun(vec!["ip:203.0.113.5:progress".to_owned()]))
	);

	// A route's declared limit counts as spent too
	let outcome = api
		.handle(
			request(Method::POST, "/api/test/limited-then-forward", ""),
			"203.0.113.5",
			"http",
		)
		.await;
	let Outcome::Forward(forwarded) = outcome else {
		panic!("expected a forward");
	};
	assert_eq!(
		forwarded.extensions().get::<SpentInBun>(),
		Some(&SpentInBun(vec!["ip:203.0.113.5:progress".to_owned()]))
	);

	// A forward that spent nothing names nothing
	let outcome = api
		.handle(
			request(Method::POST, "/api/test/forward", "bun please"),
			"203.0.113.5",
			"http",
		)
		.await;
	let Outcome::Forward(forwarded) = outcome else {
		panic!("expected a forward");
	};
	assert_eq!(forwarded.extensions().get::<SpentInBun>(), None);
}

#[tokio::test]
async fn without_bun_s_answer_a_forward_names_no_keys() {
	// Nothing listens on 19499: nothing was spent, so Bun's route spends
	let api = api(19499);
	let outcome = api
		.handle(
			request(Method::POST, "/api/test/spend-then-forward", ""),
			"203.0.113.5",
			"http",
		)
		.await;

	let Outcome::Forward(forwarded) = outcome else {
		panic!("expected a forward");
	};
	assert_eq!(forwarded.extensions().get::<SpentInBun>(), None);
}

/// A Bun limits socket at `path` answering every line with `answer`, recording the lines it read
/// after the secret.
fn fake_socket(path: &Path, answer: &'static str) -> Seen {
	use tokio::io::{AsyncBufReadExt as _, AsyncWriteExt as _};

	let listener = tokio::net::UnixListener::bind(path).unwrap_or_else(|e| panic!("{e}"));
	let seen: Seen = Arc::default();
	let record = Arc::clone(&seen);

	tokio::spawn(async move {
		loop {
			let Ok((stream, _)) = listener.accept().await else {
				return;
			};
			let record = Arc::clone(&record);
			tokio::spawn(async move {
				let mut lines = tokio::io::BufReader::new(stream).lines();

				if lines.next_line().await.ok().flatten().as_deref() != Some(SECRET) {
					return;
				}

				while let Ok(Some(line)) = lines.next_line().await {
					record
						.lock()
						.unwrap_or_else(PoisonError::into_inner)
						.push(line);
					let reply = format!("{answer}\n");
					if lines
						.get_mut()
						.get_mut()
						.write_all(reply.as_bytes())
						.await
						.is_err()
					{
						return;
					}
				}
			});
		}
	});

	seen
}

#[tokio::test]
async fn a_bun_owned_limit_is_spent_on_bun_s_socket_when_there_is_one() {
	let http = fake_bun(19491, r#"{"retryAfter":null}"#).await;
	let dir = SocketDir::create(&std::env::temp_dir()).unwrap_or_else(|e| panic!("{e}"));
	let socket = fake_socket(&dir.socket(), "7");
	let api = api_with_socket(19491, &[], Some(&dir.socket()));

	for _ in 0..2 {
		let (status, headers, _) = answer(
			api.handle(
				request(Method::GET, "/api/test/limited", ""),
				"203.0.113.5",
				"http",
			)
			.await,
		)
		.await;

		assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
		assert_eq!(
			headers.get("retry-after").map(http::HeaderValue::as_bytes),
			Some(&b"7"[..])
		);
	}

	assert_eq!(
		seen_lines(&socket),
		[r#"{"checks":[["ip:203.0.113.5:progress","progress","ip:203.0.113.5"]]}"#; 2]
	);
	assert_eq!(seen_lines(&http), Vec::<String>::new());
}

#[tokio::test]
async fn without_bun_s_socket_a_limit_is_spent_over_http() {
	let http = fake_bun(19492, r#"{"retryAfter":3}"#).await;
	let dir = SocketDir::create(&std::env::temp_dir()).unwrap_or_else(|e| panic!("{e}"));
	// Nobody listens on the socket
	let api = api_with_socket(19492, &[], Some(&dir.socket()));

	let (status, headers, _) = answer(
		api.handle(
			request(Method::GET, "/api/test/limited", ""),
			"203.0.113.5",
			"http",
		)
		.await,
	)
	.await;

	assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
	assert_eq!(
		headers.get("retry-after").map(http::HeaderValue::as_bytes),
		Some(&b"3"[..])
	);
	assert_eq!(seen_lines(&http).len(), 1);
}

#[tokio::test]
async fn a_socket_answer_that_is_no_answer_hands_the_request_to_bun() {
	let _http = fake_bun(19493, r#"{"retryAfter":null}"#).await;
	let dir = SocketDir::create(&std::env::temp_dir()).unwrap_or_else(|e| panic!("{e}"));
	let _socket = fake_socket(&dir.socket(), "bad");
	let api = api_with_socket(19493, &[], Some(&dir.socket()));

	let outcome = api
		.handle(
			request(Method::GET, "/api/test/limited", ""),
			"203.0.113.5",
			"http",
		)
		.await;

	assert!(matches!(outcome, Outcome::Forward(_)));
}

#[tokio::test]
async fn a_spend_bun_took_without_answering_is_a_503_never_a_forward() {
	use tokio::io::AsyncBufReadExt as _;

	let http = fake_bun(19494, r#"{"retryAfter":null}"#).await;
	let dir = SocketDir::create(&std::env::temp_dir()).unwrap_or_else(|e| panic!("{e}"));
	let listener = tokio::net::UnixListener::bind(dir.socket()).unwrap_or_else(|e| panic!("{e}"));
	let read: Seen = Arc::default();
	let record = Arc::clone(&read);

	// Bun reads the checks (it may spend them) and never answers before the deadline
	tokio::spawn(async move {
		while let Ok((stream, _)) = listener.accept().await {
			let record = Arc::clone(&record);
			tokio::spawn(async move {
				let mut lines = tokio::io::BufReader::new(stream).lines();
				while let Ok(Some(line)) = lines.next_line().await {
					record
						.lock()
						.unwrap_or_else(PoisonError::into_inner)
						.push(line);
				}
			});
		}
	});
	let api = api_with_socket(19494, &[], Some(&dir.socket()));

	let outcome = api
		.handle(
			request(Method::GET, "/api/test/limited", ""),
			"203.0.113.5",
			"http",
		)
		.await;
	assert!(!matches!(outcome, Outcome::Forward(_)));
	let (status, headers, _) = answer(outcome).await;

	assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
	assert_eq!(
		headers.get("retry-after").map(http::HeaderValue::as_bytes),
		Some(&b"5"[..])
	);
	// The secret and the checks, once: not sent again on a new connection, nor over HTTP
	assert_eq!(seen_lines(&read).len(), 2);
	assert_eq!(seen_lines(&http), Vec::<String>::new());
}

#[tokio::test]
async fn a_spend_over_http_that_reached_bun_without_an_answer_is_a_503() {
	use tokio::io::AsyncReadExt as _;

	// Bun reads the spend (it may count it) and drops the connection without an answer
	let listener = tokio::net::TcpListener::bind("127.0.0.1:19495")
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	tokio::spawn(async move {
		while let Ok((mut stream, _)) = listener.accept().await {
			let mut buffer = [0_u8; 4096];
			let _ = stream.read(&mut buffer).await;
		}
	});
	let api = api(19495);

	let outcome = api
		.handle(
			request(Method::GET, "/api/test/limited", ""),
			"203.0.113.5",
			"http",
		)
		.await;
	assert!(!matches!(outcome, Outcome::Forward(_)));
	let (status, _, _) = answer(outcome).await;

	assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
}
