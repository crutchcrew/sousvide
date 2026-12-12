//! The media routes (feature `proxy`) end to end: the engine in front of a fake web process (this
//! test binary re-run through `SOUSVIDE_WEB_COMMAND`, see `fake_child`) and a fake googlevideo
//! server reached through `SOUSVIDE_UPSTREAM_OVERRIDE`. Each test uses its own ports in 18300–18399.

use std::convert::Infallible;
use std::fmt::Write as _;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use bytes::Bytes;
use hmac::{Hmac, Mac as _};
use http::{HeaderMap, Method, Request, Response, StatusCode};
use http_body_util::{BodyExt as _, Full, StreamBody};
use hyper::body::{Frame, Incoming};
use hyper_util::rt::{TokioExecutor, TokioIo};
use sousvide_engine::auth::media_url::MediaUrls;
use sousvide_engine::auth::secrets::{AuthSecrets, kid};
use sousvide_engine::auth::signed_url::{AirplayClaims, AirplayUrls, airplay_path};
use sousvide_engine::auth::ticket::Tickets;
use sousvide_engine::net::client_addr::client_key;

const FAKE_CHILD: &str = "SOUSVIDE_FAKE_CHILD";
const SECRET: &str = "media-proxy-test-secret-0123456789abcdef";
const VIDEO: &str = "dQw4w9WgXcQ";
const HOST: &str = "rr1---sn-test.googlevideo.com";

type Body = axum::body::Body;

// ---------- the fake child ----------

async fn child_routes(request: Request<Incoming>) -> Result<Response<Body>, Infallible> {
	let text = match request.uri().path() {
		"/healthz" => "ok v0.0.0-fake\n".to_owned(),
		"/metrics" => String::new(),
		_ => format!("child {} {}", request.method(), request.uri()),
	};

	Ok(Response::new(Body::from(text)))
}

/// The fake web process. It does nothing unless the engine started it (`SOUSVIDE_FAKE_CHILD`).
#[test]
#[ignore = "run by the engine as its child"]
fn fake_child() {
	if std::env::var(FAKE_CHILD).is_err() {
		return;
	}

	let port: u16 = std::env::var("PORT")
		.ok()
		.and_then(|p| p.parse().ok())
		.unwrap_or_else(|| panic!("PORT"));
	let runtime = tokio::runtime::Runtime::new().unwrap_or_else(|e| panic!("{e}"));

	runtime.block_on(async move {
		let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
			.await
			.unwrap_or_else(|e| panic!("{e}"));
		let parent = std::os::unix::process::parent_id();
		tokio::spawn(async move {
			loop {
				tokio::time::sleep(Duration::from_millis(200)).await;

				if std::os::unix::process::parent_id() != parent {
					std::process::exit(0);
				}
			}
		});
		let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
			.unwrap_or_else(|e| panic!("{e}"));

		loop {
			tokio::select! {
				accepted = listener.accept() => {
					let Ok((stream, _)) = accepted else { continue };
					tokio::spawn(async move {
						let _ = hyper::server::conn::http1::Builder::new()
							.serve_connection(TokioIo::new(stream), hyper::service::service_fn(child_routes))
							.await;
					});
				}
				_ = term.recv() => std::process::exit(0),
			}
		}
	});
}

// ---------- the fake googlevideo ----------

/// What the fake upstream saw: one line per request, and how many streams the engine abandoned.
#[derive(Default)]
struct Seen {
	requests: Mutex<Vec<String>>,
	aborted: AtomicUsize,
}

impl Seen {
	fn last(&self) -> String {
		self.requests
			.lock()
			.unwrap_or_else(std::sync::PoisonError::into_inner)
			.last()
			.cloned()
			.unwrap_or_default()
	}
}

fn query_value<'a>(query: &'a str, name: &str) -> Option<&'a str> {
	query
		.split('&')
		.find_map(|pair| pair.strip_prefix(name)?.strip_prefix('='))
}

/// A chunk every 20 ms until the engine lets go of the stream, which `seen` counts.
fn hanging_body(seen: &Arc<Seen>) -> Body {
	let (tx, mut rx) = tokio::sync::mpsc::channel::<Result<Frame<Bytes>, Infallible>>(1);
	let seen = Arc::clone(seen);
	tokio::spawn(async move {
		loop {
			if tx
				.send(Ok(Frame::data(Bytes::from_static(b"chunk;"))))
				.await
				.is_err()
			{
				seen.aborted.fetch_add(1, Ordering::SeqCst);
				return;
			}

			tokio::time::sleep(Duration::from_millis(20)).await;
		}
	});

	Body::new(StreamBody::new(stream_from(move |cx| rx.poll_recv(cx))))
}

fn upstream_routes(seen: &Arc<Seen>, request: &Request<Incoming>) -> Response<Body> {
	let query = request.uri().query().unwrap_or("").to_owned();
	let range = request
		.headers()
		.get(http::header::RANGE)
		.and_then(|v| v.to_str().ok())
		.map(str::to_owned);
	let mut line = format!("{} {}", request.method(), request.uri());

	for name in [
		"range",
		"content-type",
		"origin",
		"cookie",
		"x-sousvide-ticket",
	] {
		if let Some(value) = request.headers().get(name).and_then(|v| v.to_str().ok()) {
			let _ = write!(line, " | {name}: {value}");
		}
	}

	seen.requests
		.lock()
		.unwrap_or_else(std::sync::PoisonError::into_inner)
		.push(line);

	let mut response = Response::new(Body::empty());
	let headers = response.headers_mut();
	headers.insert(
		"content-type",
		"video/mp4".parse().unwrap_or_else(|e| panic!("{e}")),
	);
	headers.insert(
		"accept-ranges",
		"bytes".parse().unwrap_or_else(|e| panic!("{e}")),
	);
	headers.insert(
		"set-cookie",
		"leak=1".parse().unwrap_or_else(|e| panic!("{e}")),
	);

	match query_value(&query, "mode") {
		Some("416") => {
			*response.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
			response.headers_mut().insert(
				"content-range",
				"bytes */10".parse().unwrap_or_else(|e| panic!("{e}")),
			);
		}
		Some("500") => *response.status_mut() = StatusCode::INTERNAL_SERVER_ERROR,
		Some("evil") => {
			*response.status_mut() = StatusCode::FOUND;
			response.headers_mut().insert(
				"location",
				"https://evil.example.com/videoplayback"
					.parse()
					.unwrap_or_else(|e| panic!("{e}")),
			);
		}
		Some("hop") => {
			*response.status_mut() = StatusCode::FOUND;
			response.headers_mut().insert(
				"location",
				"/videoplayback?mode=plain"
					.parse()
					.unwrap_or_else(|e| panic!("{e}")),
			);
		}
		Some("hang") => *response.body_mut() = hanging_body(seen),
		_ if range.as_deref() == Some("bytes=2-5") => {
			*response.status_mut() = StatusCode::PARTIAL_CONTENT;
			response.headers_mut().insert(
				"content-range",
				"bytes 2-5/10".parse().unwrap_or_else(|e| panic!("{e}")),
			);
			response.headers_mut().insert(
				"content-length",
				"4".parse().unwrap_or_else(|e| panic!("{e}")),
			);
			*response.body_mut() = Body::from("2345");
		}
		_ => {
			response.headers_mut().insert(
				"content-length",
				"10".parse().unwrap_or_else(|e| panic!("{e}")),
			);

			if request.method() != Method::HEAD {
				*response.body_mut() = Body::from("0123456789");
			}
		}
	}

	response
}

fn stream_from<T, F>(poll: F) -> impl futures_core::Stream<Item = T>
where
	F: FnMut(&mut std::task::Context<'_>) -> std::task::Poll<Option<T>> + Unpin,
{
	struct FromFn<F>(F);

	impl<T, F> futures_core::Stream for FromFn<F>
	where
		F: FnMut(&mut std::task::Context<'_>) -> std::task::Poll<Option<T>> + Unpin,
	{
		type Item = T;

		fn poll_next(
			mut self: std::pin::Pin<&mut Self>,
			cx: &mut std::task::Context<'_>,
		) -> std::task::Poll<Option<T>> {
			(self.0)(cx)
		}
	}

	FromFn(poll)
}

async fn start_upstream(port: u16) -> Arc<Seen> {
	let seen = Arc::new(Seen::default());
	let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	let served = Arc::clone(&seen);

	tokio::spawn(async move {
		loop {
			let Ok((stream, _)) = listener.accept().await else {
				continue;
			};
			let seen = Arc::clone(&served);
			tokio::spawn(async move {
				let service = hyper::service::service_fn(move |request| {
					std::future::ready(Ok::<_, Infallible>(upstream_routes(&seen, &request)))
				});
				let _ = hyper::server::conn::http1::Builder::new()
					.serve_connection(TokioIo::new(stream), service)
					.await;
			});
		}
	});

	seen
}

// ---------- the engine under test ----------

struct Engine {
	process: Child,
	port: u16,
}

impl Engine {
	fn start(port: u16, web_port: u16, upstream_port: u16, extra: &[(&str, &str)]) -> Self {
		let exe = std::env::current_exe().unwrap_or_else(|e| panic!("{e}"));
		let command = format!(
			"'{}' fake_child --exact --ignored --nocapture --test-threads=1",
			exe.display()
		);
		let mut process = Command::new(env!("CARGO_BIN_EXE_sousvide-engine"));
		process
			.env_clear()
			.env("PATH", std::env::var("PATH").unwrap_or_default())
			.env(FAKE_CHILD, "1")
			.env("SOUSVIDE_HOST", "127.0.0.1")
			.env("SOUSVIDE_PORT", port.to_string())
			.env("SOUSVIDE_WEB_PORT", web_port.to_string())
			.env("SOUSVIDE_WEB_COMMAND", command)
			.env("SOUSVIDE_WEB_DIR", std::env::temp_dir())
			// The tests' databases hold only the tables the media routes read, not a migrated schema
			.env("SOUSVIDE_ENGINE_FEATURES", "proxy,images")
			.env("SOUSVIDE_AUTH_SECRETS", SECRET)
			.env("SOUSVIDE_BENCH", "1")
			.env(
				"SOUSVIDE_UPSTREAM_OVERRIDE",
				format!(
					"rr9---dead.googlevideo.com=http://127.0.0.1:18399,*.googlevideo.com=http://127.0.0.1:{upstream_port},www.youtube.com=http://127.0.0.1:{upstream_port}"
				),
			)
			.stdout(Stdio::null())
			.stderr(Stdio::inherit());

		for (name, value) in extra {
			process.env(name, value);
		}

		Self {
			process: process.spawn().unwrap_or_else(|e| panic!("{e}")),
			port,
		}
	}

	fn url(&self, path: &str) -> String {
		format!("http://127.0.0.1:{}{path}", self.port)
	}
}

impl Drop for Engine {
	fn drop(&mut self) {
		if let Ok(None) = self.process.try_wait() {
			let _ = Command::new("kill")
				.arg("-TERM")
				.arg(self.process.id().to_string())
				.status();
			let started = Instant::now();

			while started.elapsed() < Duration::from_secs(10) {
				if let Ok(Some(_)) = self.process.try_wait() {
					return;
				}

				std::thread::sleep(Duration::from_millis(20));
			}
		}

		let _ = self.process.kill();
	}
}

type Client = hyper_util::client::legacy::Client<
	hyper_util::client::legacy::connect::HttpConnector,
	Full<Bytes>,
>;

fn client() -> Client {
	hyper_util::client::legacy::Client::builder(TokioExecutor::new()).build_http()
}

struct Answer {
	status: StatusCode,
	headers: HeaderMap,
	body: String,
}

impl Answer {
	fn header(&self, name: &str) -> Option<&str> {
		self.headers.get(name).and_then(|v| v.to_str().ok())
	}
}

fn request(method: Method, url: &str, headers: &[(&str, &str)]) -> Request<Full<Bytes>> {
	let mut builder = Request::builder().method(method).uri(url);

	for (name, value) in headers {
		builder = builder.header(*name, *value);
	}

	builder
		.body(Full::default())
		.unwrap_or_else(|e| panic!("{e}"))
}

async fn send(client: &Client, request: Request<Full<Bytes>>) -> Answer {
	let response = client
		.request(request)
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	let (parts, body) = response.into_parts();
	let bytes = body
		.collect()
		.await
		.unwrap_or_else(|e| panic!("{e}"))
		.to_bytes();

	Answer {
		status: parts.status,
		headers: parts.headers,
		body: String::from_utf8_lossy(&bytes).into_owned(),
	}
}

async fn get(client: &Client, url: &str, headers: &[(&str, &str)]) -> Answer {
	send(client, request(Method::GET, url, headers)).await
}

async fn until_ready(client: &Client, engine: &Engine) {
	let started = Instant::now();

	loop {
		if let Ok(Ok(response)) = tokio::time::timeout(
			Duration::from_secs(2),
			client.request(request(Method::GET, &engine.url("/healthz"), &[])),
		)
		.await
			&& response.status() == StatusCode::OK
		{
			return;
		}

		assert!(
			started.elapsed() < Duration::from_secs(20),
			"engine never became ready"
		);
		tokio::time::sleep(Duration::from_millis(100)).await;
	}
}

fn secrets() -> AuthSecrets {
	AuthSecrets::new(vec![SECRET.to_owned()]).unwrap_or_else(|e| panic!("{e}"))
}

fn now_ms() -> u64 {
	sousvide_engine::unix_ms()
}

fn ticket() -> String {
	Tickets::new(&secrets()).sign(VIDEO, &client_key("127.0.0.1"), now_ms())
}

/// An access token for user `u1` in session `sid`, as `signAccess` mints it.
fn access_token(sid: &str) -> String {
	let now = now_ms() / 1000;
	let header = URL_SAFE_NO_PAD.encode(format!(r#"{{"alg":"HS256","kid":"{}"}}"#, kid(SECRET)));
	let claims = URL_SAFE_NO_PAD.encode(format!(
		r#"{{"sid":"{sid}","sub":"u1","iat":{now},"exp":{}}}"#,
		now + 600
	));
	let input = format!("{header}.{claims}");
	let mut mac =
		Hmac::<sha2::Sha256>::new_from_slice(SECRET.as_bytes()).unwrap_or_else(|e| panic!("{e}"));
	mac.update(input.as_bytes());

	format!(
		"{input}.{}",
		URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
	)
}

/// A session database like the app's, with user `u1`, live session `s1` and revoked `s2`.
fn database(name: &str) -> PathBuf {
	let path = std::env::temp_dir().join(format!(
		"sousvide-media-{name}-{}-{}.db",
		std::process::id(),
		now_ms()
	));
	let connection = rusqlite::Connection::open(&path).unwrap_or_else(|e| panic!("{e}"));
	connection
		.execute_batch(
			"PRAGMA journal_mode = WAL;
			CREATE TABLE users (id text PRIMARY KEY, username text NOT NULL, role text NOT NULL DEFAULT 'user');
			CREATE TABLE sessions (id text PRIMARY KEY, userId text NOT NULL, expiresAt integer NOT NULL, revokedAt integer);
			CREATE TABLE api_tokens (id text PRIMARY KEY, userId text NOT NULL, hash text NOT NULL, scopes text NOT NULL, lastUsedAt integer NOT NULL, expiresAt integer, revokedAt integer);
			INSERT INTO users VALUES ('u1', 'alice', 'user');
			INSERT INTO sessions VALUES ('s1', 'u1', 0, NULL), ('s2', 'u1', 0, 5);",
		)
		.unwrap_or_else(|e| panic!("{e}"));
	path
}

fn proxy_path(path: &str, query: &str) -> String {
	format!("/player/proxy/{path}?__host={HOST}&{query}")
}

// ---------- tests ----------

#[tokio::test]
#[expect(
	clippy::too_many_lines,
	reason = "one engine walks through the proxy's answers in order"
)]
async fn the_player_proxy_relays_allowed_targets_like_the_app() {
	let upstream = start_upstream(18302).await;
	let engine = Engine::start(18300, 18301, 18302, &[("SOUSVIDE_ACCESS", "public")]);
	let client = client();
	until_ready(&client, &engine).await;
	let ticket = ticket();
	let with_ticket = [("x-sousvide-ticket", ticket.as_str())];

	// A full response: the query minus __host, only the allowed headers either way
	let full = get(
		&client,
		&engine.url(&proxy_path("videoplayback", "itag=18&b=x+y")),
		&[
			("x-sousvide-ticket", &ticket),
			("cookie", "at=secret"),
			("content-type", "text/plain"),
		],
	)
	.await;
	assert_eq!(full.status, StatusCode::OK);
	assert_eq!(full.body, "0123456789");
	assert_eq!(
		upstream.last(),
		"GET /videoplayback?itag=18&b=x+y | content-type: text/plain"
	);
	assert_eq!(full.header("content-length"), Some("10"));
	assert_eq!(full.header("content-type"), Some("video/mp4"));
	assert_eq!(full.header("accept-ranges"), Some("bytes"));
	assert_eq!(full.header("cache-control"), Some("no-store"));
	assert_eq!(
		full.header("content-security-policy"),
		Some("default-src 'none'; sandbox")
	);
	assert_eq!(
		full.header("cross-origin-resource-policy"),
		Some("same-origin")
	);
	assert_eq!(
		full.header("cross-origin-opener-policy"),
		Some("same-origin")
	);
	assert_eq!(full.header("referrer-policy"), Some("same-origin"));
	assert_eq!(full.header("x-content-type-options"), Some("nosniff"));
	assert_eq!(full.header("set-cookie"), None);

	// Ranges pass through
	let partial = get(
		&client,
		&engine.url(&proxy_path("videoplayback", "itag=18")),
		&[("x-sousvide-ticket", &ticket), ("range", "bytes=2-5")],
	)
	.await;
	assert_eq!(partial.status, StatusCode::PARTIAL_CONTENT);
	assert_eq!(partial.body, "2345");
	assert_eq!(partial.header("content-range"), Some("bytes 2-5/10"));

	let unsatisfiable = get(
		&client,
		&engine.url(&proxy_path("videoplayback", "mode=416")),
		&with_ticket,
	)
	.await;
	assert_eq!(unsatisfiable.status, StatusCode::RANGE_NOT_SATISFIABLE);
	assert_eq!(unsatisfiable.header("content-range"), Some("bytes */10"));

	// HEAD asks upstream for HEAD and sends no body
	let head = send(
		&client,
		request(
			Method::HEAD,
			&engine.url(&proxy_path("videoplayback", "itag=18")),
			&with_ticket,
		),
	)
	.await;
	assert_eq!(head.status, StatusCode::OK);
	assert_eq!(head.body, "");
	assert_eq!(head.header("content-length"), Some("10"));
	assert!(upstream.last().starts_with("HEAD /videoplayback"));

	// Upstream errors keep their status; failures are a bodiless 502
	let failed = get(
		&client,
		&engine.url(&proxy_path("videoplayback", "mode=500")),
		&with_ticket,
	)
	.await;
	assert_eq!(failed.status, StatusCode::INTERNAL_SERVER_ERROR);

	let dead = get(
		&client,
		&engine.url("/player/proxy/videoplayback?__host=rr9---dead.googlevideo.com"),
		&with_ticket,
	)
	.await;
	assert_eq!(dead.status, StatusCode::BAD_GATEWAY);
	assert_eq!(dead.body, "");

	// Redirects are followed only to allowed targets
	let hop = get(
		&client,
		&engine.url(&proxy_path("videoplayback", "mode=hop")),
		&with_ticket,
	)
	.await;
	assert_eq!(
		(hop.status, hop.body.as_str()),
		(StatusCode::OK, "0123456789")
	);

	let evil = get(
		&client,
		&engine.url(&proxy_path("videoplayback", "mode=evil")),
		&with_ticket,
	)
	.await;
	assert_eq!(
		(evil.status, evil.body.as_str()),
		(StatusCode::BAD_GATEWAY, "target not allowed")
	);
	assert_eq!(
		evil.header("content-type"),
		Some("text/plain;charset=utf-8")
	);

	// Refusals
	let no_ticket = get(
		&client,
		&engine.url(&proxy_path("videoplayback", "itag=18")),
		&[],
	)
	.await;
	assert_eq!(
		(no_ticket.status, no_ticket.body.as_str()),
		(StatusCode::UNAUTHORIZED, "sign in")
	);
	assert_eq!(
		no_ticket.header("www-authenticate"),
		Some(r#"Bearer realm="sousvide""#)
	);

	let forged = get(
		&client,
		&engine.url(&proxy_path("videoplayback", "itag=18")),
		&[("x-sousvide-ticket", "v1.nope")],
	)
	.await;
	assert_eq!(forged.status, StatusCode::UNAUTHORIZED);

	let no_host = get(
		&client,
		&engine.url("/player/proxy/videoplayback"),
		&with_ticket,
	)
	.await;
	assert_eq!(
		(no_host.status, no_host.body.as_str()),
		(StatusCode::BAD_REQUEST, "host not allowed")
	);

	for path in [
		"/player/proxy/videoplayback?__host=evil.example.com",
		"/player/proxy/other?__host=rr1---sn-test.googlevideo.com",
		"/player/proxy/videoplayback?__host=rr1---sn-test.googlevideo.com:8443",
		"/player/proxy/api/timedtext/..%5C..%5Cvideoplayback?__host=www.youtube.com",
	] {
		let refused = get(&client, &engine.url(path), &with_ticket).await;
		assert_eq!(
			(refused.status, refused.body.as_str()),
			(StatusCode::NOT_FOUND, "not found"),
			"{path}"
		);
	}

	// Captions: GET only, and the YouTube origin is sent
	let captions = get(
		&client,
		&engine.url("/player/proxy/api/timedtext?__host=www.youtube.com&lang=en"),
		&with_ticket,
	)
	.await;
	assert_eq!(captions.status, StatusCode::OK);
	assert!(
		upstream
			.last()
			.contains("/api/timedtext?lang=en | origin: https://www.youtube.com"),
		"{}",
		upstream.last()
	);

	let post = send(
		&client,
		request(
			Method::POST,
			&engine.url("/player/proxy/api/timedtext?__host=www.youtube.com"),
			&[
				("x-sousvide-ticket", &ticket),
				("sec-fetch-site", "same-origin"),
			],
		),
	)
	.await;
	assert_eq!(post.status, StatusCode::METHOD_NOT_ALLOWED);
	assert_eq!(post.header("allow"), Some("GET, HEAD"));

	// The app answers what the engine doesn't decide: other methods, cross-site writes
	let put = send(
		&client,
		request(
			Method::PUT,
			&engine.url(&proxy_path("videoplayback", "a=1")),
			&with_ticket,
		),
	)
	.await;
	assert!(
		put.body.starts_with("child PUT /player/proxy/"),
		"{}",
		put.body
	);

	let cross_site = send(
		&client,
		request(
			Method::POST,
			&engine.url(&proxy_path("videoplayback", "a=1")),
			&[
				("x-sousvide-ticket", &ticket),
				("origin", "https://evil.example.com"),
			],
		),
	)
	.await;
	assert!(
		cross_site.body.starts_with("child POST"),
		"{}",
		cross_site.body
	);

	// A same-origin POST (SABR) is relayed with its body
	let sabr = send(
		&client,
		Request::post(engine.url(&proxy_path("videoplayback", "rn=1")))
			.header("x-sousvide-ticket", &ticket)
			.header("origin", engine.url(""))
			.header("content-type", "application/x-protobuf")
			.body(Full::new(Bytes::from_static(b"\x00")))
			.unwrap_or_else(|e| panic!("{e}")),
	)
	.await;
	assert_eq!(sabr.status, StatusCode::OK);
	assert!(upstream.last().starts_with("POST /videoplayback?rn=1"));

	// The request and byte series
	let metrics = get(&client, &engine.url("/metrics"), &[]).await;
	assert!(
		metrics.body.contains(
			r#"sousvide_http_requests_total{method="GET",route="/player/proxy/[...path]",status="200"}"#
		),
		"{}",
		metrics.body
	);
	assert!(
		metrics
			.body
			.contains("# TYPE sousvide_proxy_bytes_total counter\nsousvide_proxy_bytes_total "),
		"{}",
		metrics.body
	);
	assert!(
		metrics.body.contains("sousvide_proxy_streams 0\n"),
		"{}",
		metrics.body
	);
}

#[tokio::test]
async fn streams_are_capped_and_released_when_the_client_goes_away() {
	let upstream = start_upstream(18312).await;
	let engine = Engine::start(18310, 18311, 18312, &[("SOUSVIDE_ACCESS", "public")]);
	let client = client();
	until_ready(&client, &engine).await;
	let ticket = ticket();
	let url = engine.url(&proxy_path("videoplayback", "mode=hang"));

	let mut open = Vec::new();

	for _ in 0..6 {
		let response = client
			.request(request(
				Method::GET,
				&url,
				&[("x-sousvide-ticket", &ticket)],
			))
			.await
			.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(response.status(), StatusCode::OK);
		let mut body = response.into_body();
		let first = body.frame().await;
		assert!(first.is_some_and(|frame| frame.is_ok()));
		open.push(body);
	}

	let refused = get(&client, &url, &[("x-sousvide-ticket", &ticket)]).await;
	assert_eq!(refused.status, StatusCode::TOO_MANY_REQUESTS);
	assert_eq!(refused.header("retry-after"), Some("1"));
	assert!(refused.body.contains("RATE_LIMITED"));

	let metrics = get(&client, &engine.url("/metrics"), &[]).await;
	assert!(
		metrics.body.contains("sousvide_proxy_streams 6\n"),
		"{}",
		metrics.body
	);

	// Hanging up ends the upstream request and frees the slot
	drop(open.pop());
	let started = Instant::now();

	while upstream.aborted.load(Ordering::SeqCst) == 0 {
		assert!(
			started.elapsed() < Duration::from_secs(5),
			"upstream never saw the abort"
		);
		tokio::time::sleep(Duration::from_millis(20)).await;
	}

	let again = client
		.request(request(
			Method::GET,
			&url,
			&[("x-sousvide-ticket", &ticket)],
		))
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	assert_eq!(again.status(), StatusCode::OK);
}

#[tokio::test]
async fn the_daily_byte_budget_refuses_until_midnight() {
	let _upstream = start_upstream(18322).await;
	let engine = Engine::start(
		18320,
		18321,
		18322,
		&[
			("SOUSVIDE_ACCESS", "public"),
			("SOUSVIDE_PROXY_DAILY_BYTES", "10"),
		],
	);
	let client = client();
	until_ready(&client, &engine).await;
	let ticket = ticket();
	let url = engine.url(&proxy_path("videoplayback", "itag=18"));

	let first = get(&client, &url, &[("x-sousvide-ticket", &ticket)]).await;
	assert_eq!(first.body, "0123456789");

	let refused = get(&client, &url, &[("x-sousvide-ticket", &ticket)]).await;
	assert_eq!(refused.status, StatusCode::TOO_MANY_REQUESTS);
	let retry_after: u64 = refused
		.header("retry-after")
		.and_then(|value| value.parse().ok())
		.unwrap_or(0);
	assert!((1..=86_400).contains(&retry_after), "{retry_after}");
}

#[tokio::test]
async fn private_instances_relay_for_signed_in_users_and_signed_urls() {
	let upstream = start_upstream(18332).await;
	let database = database("private");
	let database_path = database.display().to_string();
	let engine = Engine::start(
		18330,
		18331,
		18332,
		&[("SOUSVIDE_DATABASE_PATH", &database_path)],
	);
	let client = client();
	until_ready(&client, &engine).await;
	let url = engine.url(&proxy_path("videoplayback", "itag=18"));

	// Signed in by cookie: no ticket needed
	let cookie = format!("at={}", access_token("s1"));
	let signed_in = get(&client, &url, &[("cookie", &cookie)]).await;
	assert_eq!(signed_in.body, "0123456789");

	// Anonymous, revoked or refreshable sessions are the app's to answer
	let revoked = format!("at={}", access_token("s2"));
	let refreshable = "rt=refresh".to_owned();

	for headers in [
		vec![],
		vec![("cookie", revoked.as_str())],
		vec![("cookie", refreshable.as_str())],
	] {
		let answer = get(&client, &url, &headers).await;
		assert!(
			answer.body.starts_with("child GET /player/proxy/"),
			"{headers:?}: {}",
			answer.body
		);
	}

	// Signed /videoplayback URLs need no session
	let now_s = i64::try_from(now_ms() / 1000).unwrap_or(i64::MAX);
	let signed = MediaUrls::new(&secrets())
		.videoplayback_url(
			"http://127.0.0.1:18330",
			&format!(
				"https://{HOST}/videoplayback?itag=18&id=abc&mime=video%2Fmp4&expire={}",
				now_s + 3600
			),
			VIDEO,
			None,
			now_s,
		)
		.unwrap_or_else(|e| panic!("{e}"));
	let playback = get(&client, &signed, &[("range", "bytes=2-5")]).await;
	assert_eq!(playback.status, StatusCode::PARTIAL_CONTENT);
	assert_eq!(playback.body, "2345");
	assert_eq!(playback.header("access-control-allow-origin"), Some("*"));
	assert_eq!(
		playback.header("access-control-expose-headers"),
		Some("Content-Length, Content-Range, Accept-Ranges")
	);
	assert_eq!(playback.header("cross-origin-resource-policy"), None);
	assert!(upstream.last().contains("itag=18"), "{}", upstream.last());
	assert!(!upstream.last().contains("svs="), "{}", upstream.last());

	let tampered = get(&client, &signed.replace("itag=18", "itag=22"), &[]).await;
	assert!(
		tampered.body.starts_with("child GET /videoplayback"),
		"{}",
		tampered.body
	);

	// AirPlay segments are relayed with their content type; playlists go to the app
	let segment = AirplayClaims {
		video_id: VIDEO.to_owned(),
		exp: now_s + 600,
		name: "seg.ts".to_owned(),
		upstream: format!("https://{HOST}/videoplayback/id/abc/itag/18"),
	};
	let signature = AirplayUrls::new(&secrets()).sign(&segment);
	let airplay = get(
		&client,
		&engine.url(&airplay_path(&segment, &signature)),
		&[],
	)
	.await;
	assert_eq!(airplay.status, StatusCode::OK);
	assert_eq!(airplay.header("content-type"), Some("video/mp2t"));
	assert_eq!(airplay.body, "0123456789");

	let playlist = AirplayClaims {
		name: "media.m3u8".to_owned(),
		upstream: "https://manifest.googlevideo.com/api/manifest/hls_playlist/x".to_owned(),
		..segment
	};
	let signature = AirplayUrls::new(&secrets()).sign(&playlist);
	let forwarded = get(
		&client,
		&engine.url(&airplay_path(&playlist, &signature)),
		&[],
	)
	.await;
	assert!(
		forwarded.body.starts_with("child GET /player/"),
		"{}",
		forwarded.body
	);

	let _ = std::fs::remove_file(&database);
}

/// A migrated database with user `u1`, live session `s1` and expired session `old`.
async fn migrated_sessions() -> (PathBuf, PathBuf) {
	let dir = std::env::temp_dir().join(format!(
		"sousvide-bench-jobs-{}-{}",
		std::process::id(),
		now_ms()
	));
	std::fs::create_dir_all(&dir).unwrap_or_else(|e| panic!("{e}"));
	let path = dir.join("sousvide.db");
	let db = sousvide_engine::db::Database::new(&path);
	db.migrate(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../packages/app/src/db/migrations"))
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	db.write(|connection| {
		connection.execute_batch(
			"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES ('u1', 'alice', 'x', 0, 0);
			INSERT INTO sessions (id, userId, expiresAt, createdAt) VALUES ('s1', 'u1', 9e15, unixepoch() * 1000), ('old', 'u1', 1, unixepoch() * 1000);",
		)?;
		Ok::<_, sousvide_engine::db::DbError>(())
	})
	.await
	.unwrap_or_else(|e| panic!("{e}"));
	db.close(true).await.unwrap_or_else(|e| panic!("{e}"));

	(dir, path)
}

#[tokio::test]
async fn the_bench_trigger_runs_engine_jobs_for_signed_in_users() {
	let (dir, path) = migrated_sessions().await;
	let database_path = path.display().to_string();
	let engine = Engine::start(
		18340,
		18341,
		18342,
		&[
			("SOUSVIDE_DATABASE_PATH", &database_path),
			("SOUSVIDE_ENGINE_FEATURES", "proxy,jobs:session-sweep"),
		],
	);
	let client = client();
	until_ready(&client, &engine).await;

	let url = engine.url("/api/bench/jobs/session-sweep");
	let cookie = format!("at={}", access_token("s1"));
	let origin = "http://127.0.0.1:18340";
	let post = |headers: &[(&str, &str)]| request(Method::POST, &url, headers);

	let ran = send(&client, post(&[("cookie", &cookie), ("origin", origin)])).await;
	assert_eq!(ran.status, StatusCode::OK, "{}", ran.body);
	let stats: serde_json::Value =
		serde_json::from_str(&ran.body).unwrap_or_else(|e| panic!("{e}"));
	assert_eq!(stats["runs"], 1);
	assert_eq!(stats["consecutiveFailures"], 0);
	assert_eq!(stats["running"], false);
	assert_eq!(stats["lastError"], serde_json::Value::Null);
	assert!(stats["lastDurationMs"].is_u64());
	assert_eq!(ran.header("cache-control"), Some("no-store"));
	assert_eq!(
		ran.header("content-type"),
		Some("application/json;charset=utf-8")
	);
	assert_eq!(ran.header("x-content-type-options"), Some("nosniff"));

	// The expired session is gone, the live one stays
	let connection = rusqlite::Connection::open(&path).unwrap_or_else(|e| panic!("{e}"));
	let left: String = connection
		.query_row("SELECT group_concat(id) FROM sessions", [], |row| {
			row.get(0)
		})
		.unwrap_or_else(|e| panic!("{e}"));
	assert_eq!(left, "s1");

	// Anonymous, cross-site, other jobs and other methods are Bun's to answer
	for (method, path, headers) in [
		(
			Method::POST,
			"/api/bench/jobs/session-sweep",
			vec![("origin", origin)],
		),
		(
			Method::POST,
			"/api/bench/jobs/session-sweep",
			vec![
				("cookie", cookie.as_str()),
				("origin", "https://evil.example"),
			],
		),
		(
			Method::POST,
			"/api/bench/jobs/canary",
			vec![("cookie", cookie.as_str()), ("origin", origin)],
		),
		(
			Method::GET,
			"/api/bench/jobs/session-sweep",
			vec![("cookie", cookie.as_str())],
		),
	] {
		let answer = send(
			&client,
			request(method.clone(), &engine.url(path), &headers),
		)
		.await;
		assert_eq!(answer.body, format!("child {method} {path}"), "{headers:?}");
	}

	// The job's series are in /metrics, as runner.ts exports them
	let metrics = get(&client, &engine.url("/metrics"), &[]).await;
	assert!(
		metrics
			.body
			.contains("sousvide_job_runs_total{job=\"session-sweep\"} 1\n"),
		"{}",
		metrics.body
	);
	assert!(
		metrics
			.body
			.contains("sousvide_job_consecutive_failures{job=\"session-sweep\"} 0\n"),
		"{}",
		metrics.body
	);

	drop(engine);
	let _ = std::fs::remove_dir_all(&dir);
}
