//! The engine in front of a fake web process: the test binary itself, re-run as the child through
//! `SOUSVIDE_WEB_COMMAND` (see `fake_child`). Each test uses its own ports in 18010–18099 and
//! 18550–18599.

use std::convert::Infallible;
use std::fmt::Write as _;
use std::io::Read as _;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

use bytes::Bytes;
use http::{HeaderMap, Request, Response, StatusCode};
use http_body_util::{BodyExt as _, Full, StreamBody};
use hyper::body::{Frame, Incoming};
use hyper_util::rt::{TokioExecutor, TokioIo};

const FAKE_CHILD: &str = "SOUSVIDE_FAKE_CHILD";

/// Set by `/freeze`: from then on the fake child accepts connections but never answers, and ignores
/// SIGTERM, as a Bun process whose event loop is stuck would.
static FROZEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

// ---------- the fake child ----------

async fn child_routes(
	request: Request<Incoming>,
) -> Result<Response<axum::body::Body>, Infallible> {
	use axum::body::Body;

	let path = request.uri().path().to_owned();
	let mut response = Response::new(Body::empty());

	if FROZEN.load(std::sync::atomic::Ordering::SeqCst) {
		std::future::pending::<()>().await;
	}

	match path.as_str() {
		"/freeze" => {
			FROZEN.store(true, std::sync::atomic::Ordering::SeqCst);
			*response.body_mut() = Body::from("frozen");
		}
		"/busy" => {
			// A slow request that keeps its connection while the child still answers others
			tokio::time::sleep(Duration::from_millis(1500)).await;
			*response.body_mut() = Body::from("done");
		}
		"/healthz" => *response.body_mut() = Body::from("ok v0.0.0-fake\n"),
		"/metrics" => {
			*response.body_mut() = Body::from(
				"# HELP sousvide_http_requests_total HTTP requests by route, method and status\n# TYPE sousvide_http_requests_total counter\nsousvide_http_requests_total{method=\"GET\",route=\"/\",status=\"200\"} 3\n",
			);
		}
		"/echo" => {
			let mut text = format!("{} {}\n", request.method(), request.uri());

			for (name, value) in request.headers() {
				let _ = writeln!(text, "{name}: {}", value.to_str().unwrap_or("?"));
			}

			*response.body_mut() = Body::from(text);
		}
		"/cookies" => {
			for cookie in [
				"a=1; Path=/",
				"b=2; Path=/; HttpOnly",
				"c=3; Path=/; Secure",
			] {
				response.headers_mut().append(
					http::header::SET_COOKIE,
					cookie.parse().unwrap_or_else(|e| panic!("{e}")),
				);
			}
		}
		"/range" => {
			let full = b"0123456789".to_vec();
			let range = request
				.headers()
				.get(http::header::RANGE)
				.and_then(|v| v.to_str().ok())
				.map(str::to_owned);
			response.headers_mut().insert(
				http::header::ACCEPT_RANGES,
				"bytes".parse().unwrap_or_else(|e| panic!("{e}")),
			);

			if range.as_deref() == Some("bytes=2-5") {
				*response.status_mut() = StatusCode::PARTIAL_CONTENT;
				response.headers_mut().insert(
					http::header::CONTENT_RANGE,
					"bytes 2-5/10".parse().unwrap_or_else(|e| panic!("{e}")),
				);
				*response.body_mut() = Body::from(full[2..6].to_vec());
			} else {
				*response.body_mut() = Body::from(full);
			}
		}
		"/stream" => {
			// One chunk now, the next after a second: the client must see the first before the second exists
			let (tx, rx) = tokio::sync::mpsc::channel::<Result<Frame<Bytes>, Infallible>>(2);
			tokio::spawn(async move {
				let _ = tx
					.send(Ok(Frame::data(Bytes::from_static(b"first;"))))
					.await;
				tokio::time::sleep(Duration::from_millis(1000)).await;
				let _ = tx
					.send(Ok(Frame::data(Bytes::from_static(b"second"))))
					.await;
			});
			let stream = tokio_stream_from(rx);
			*response.body_mut() = Body::new(StreamBody::new(stream));
		}
		"/upload" => {
			let mut body = request.into_body();
			let mut total = 0_usize;

			while let Some(frame) = body.frame().await {
				if let Ok(data) = frame.map(Frame::into_data)
					&& let Ok(data) = data
				{
					total += data.len();
				}
			}

			*response.body_mut() = Body::from(format!("{total}"));
		}
		"/exit" => std::process::exit(3),
		_ => *response.status_mut() = StatusCode::NOT_FOUND,
	}

	Ok(response)
}

/// A `Stream` over an mpsc receiver, without pulling in tokio-stream.
fn tokio_stream_from<T: Send + 'static>(
	mut rx: tokio::sync::mpsc::Receiver<T>,
) -> impl futures_core_stream::Stream<Item = T> {
	futures_core_stream::from_fn(move |cx| rx.poll_recv(cx))
}

mod futures_core_stream {
	use std::pin::Pin;
	use std::task::{Context, Poll};

	pub use futures_core::Stream;

	pub struct FromFn<F>(F);

	pub fn from_fn<T, F: FnMut(&mut Context<'_>) -> Poll<Option<T>> + Unpin>(f: F) -> FromFn<F> {
		FromFn(f)
	}

	impl<T, F: FnMut(&mut Context<'_>) -> Poll<Option<T>> + Unpin> Stream for FromFn<F> {
		type Item = T;

		fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<T>> {
			(self.0)(cx)
		}
	}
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

	// What the database looked like when this process started: the engine migrates before it
	if let Ok(path) = std::env::var("SOUSVIDE_DATABASE_PATH") {
		let recorded = rusqlite::Connection::open_with_flags(
			&path,
			rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
		)
		.and_then(|connection| {
			connection.query_row("SELECT count(*) FROM __drizzle_migrations", [], |row| {
				row.get::<_, i64>(0)
			})
		});
		eprintln!(
			"fake-child: owns {:?}, migrations recorded at start: {}",
			std::env::var("SOUSVIDE_ENGINE_OWNS").unwrap_or_default(),
			recorded.map_or_else(|error| error.to_string(), |count| count.to_string())
		);
	}

	runtime.block_on(async move {
		let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
			.await
			.unwrap_or_else(|e| panic!("{e}"));
		eprintln!("fake-child: listening on {port}");
		// Exit with the engine if it is killed outright, as a test failure might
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
				_ = term.recv() => {
					if FROZEN.load(std::sync::atomic::Ordering::SeqCst) {
						eprintln!("fake-child: SIGTERM, ignored while frozen");
						continue;
					}

					eprintln!("fake-child: SIGTERM");
					std::process::exit(0);
				}
			}
		}
	});
}

// ---------- the engine under test ----------

struct Engine {
	process: Child,
	port: u16,
	/// The engine's own database directory: with the `migrations` feature it migrates
	/// `sousvide.db` there from the app's migrations before it starts the child.
	data: PathBuf,
}

/// The app's migrations, which the engine applies at boot.
fn migrations() -> PathBuf {
	PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../packages/app/src/db/migrations")
}

impl Engine {
	fn start(port: u16, web_port: u16, extra: &[(&str, &str)], command: Option<String>) -> Self {
		let exe = std::env::current_exe().unwrap_or_else(|e| panic!("{e}"));
		let command = command.unwrap_or_else(|| {
			format!(
				"'{}' fake_child --exact --ignored --nocapture --test-threads=1",
				exe.display()
			)
		});
		let data = scratch(&format!("data-{port}"));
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
			.env("SOUSVIDE_DATABASE_PATH", data.join("sousvide.db"))
			.env("SOUSVIDE_MIGRATIONS_PATH", migrations())
			.stdout(Stdio::piped())
			.stderr(Stdio::piped());

		for (name, value) in extra {
			process.env(name, value);
		}

		Self {
			process: process.spawn().unwrap_or_else(|e| panic!("{e}")),
			port,
			data,
		}
	}

	fn url(&self, path: &str) -> String {
		format!("http://127.0.0.1:{}{path}", self.port)
	}

	fn signal(&self, signal: &str) {
		let status = Command::new("kill")
			.arg(format!("-{signal}"))
			.arg(self.process.id().to_string())
			.status();
		assert!(status.is_ok_and(|s| s.success()));
	}

	/// Waits for exit; returns the code and everything the engine (and its child) printed.
	fn wait(mut self, deadline: Duration) -> (Option<i32>, String) {
		let started = Instant::now();

		loop {
			if let Ok(Some(status)) = self.process.try_wait() {
				let mut output = String::new();

				if let Some(mut out) = self.process.stdout.take() {
					let _ = out.read_to_string(&mut output);
				}

				if let Some(mut err) = self.process.stderr.take() {
					let _ = err.read_to_string(&mut output);
				}

				return (status.code(), output);
			}

			assert!(
				started.elapsed() < deadline,
				"engine did not exit in {deadline:?}"
			);
			std::thread::sleep(Duration::from_millis(50));
		}
	}
}

impl Engine {
	fn stop(&mut self) {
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
		let _ = self.process.wait();
	}
}

impl Drop for Engine {
	/// SIGTERM first, so the engine stops its child; the child runs in its own process group and would
	/// outlive a killed engine.
	fn drop(&mut self) {
		self.stop();
		let _ = std::fs::remove_dir_all(&self.data);
	}
}

type Client = hyper_util::client::legacy::Client<
	hyper_util::client::legacy::connect::HttpConnector,
	Full<Bytes>,
>;

fn client() -> Client {
	hyper_util::client::legacy::Client::builder(TokioExecutor::new()).build_http()
}

async fn send(client: &Client, request: Request<Full<Bytes>>) -> (StatusCode, HeaderMap, String) {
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

	(
		parts.status,
		parts.headers,
		String::from_utf8_lossy(&bytes).into_owned(),
	)
}

async fn get(client: &Client, url: &str) -> (StatusCode, HeaderMap, String) {
	send(
		client,
		Request::get(url)
			.body(Full::default())
			.unwrap_or_else(|e| panic!("{e}")),
	)
	.await
}

/// Polls `/healthz` until the engine reports the child up.
async fn until_ready(client: &Client, engine: &Engine) {
	let started = Instant::now();

	loop {
		if let Ok(Ok(response)) = tokio::time::timeout(
			Duration::from_secs(2),
			client.request(
				Request::get(engine.url("/healthz"))
					.body(Full::default())
					.unwrap_or_else(|e| panic!("{e}")),
			),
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

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
	headers.get(name).and_then(|v| v.to_str().ok())
}

// ---------- tests ----------

#[tokio::test]
#[expect(
	clippy::too_many_lines,
	reason = "one engine walks through the proxy behaviours in order"
)]
async fn proxies_headers_cookies_ranges_and_streams() {
	let engine = Engine::start(18010, 18011, &[("SOUSVIDE_TRUST_PROXY", "127.0.0.1")], None);
	let client = client();
	until_ready(&client, &engine).await;

	// Forwarding headers: the client from X-Forwarded-For (the peer is a trusted proxy), the secret set
	let (status, _, body) = send(
		&client,
		Request::get(engine.url("/echo?x=1"))
			.header("host", "svid.example.com")
			.header("x-forwarded-for", "6.6.6.6, 9.9.9.9")
			.header("x-sousvide-engine", "forged")
			.header("x-sousvide-probe", "1")
			.header("connection", "keep-alive, x-hop")
			.header("x-hop", "drop me")
			.body(Full::default())
			.unwrap_or_else(|e| panic!("{e}")),
	)
	.await;
	assert_eq!(status, StatusCode::OK);
	assert!(body.starts_with("GET /echo?x=1\n"), "{body}");
	assert!(body.contains("host: svid.example.com\n"), "{body}");
	assert!(body.contains("x-forwarded-for: 9.9.9.9\n"), "{body}");
	assert!(body.contains("x-forwarded-proto: http\n"), "{body}");
	assert!(
		body.contains("x-forwarded-host: svid.example.com\n"),
		"{body}"
	);
	assert!(!body.contains("forged"), "{body}");
	assert!(!body.contains("x-sousvide-probe"), "{body}");
	assert!(!body.contains("x-hop"), "{body}");
	let secret = body
		.lines()
		.find_map(|line| line.strip_prefix("x-sousvide-engine: "))
		.unwrap_or_else(|| panic!("no secret in {body}"));
	assert_eq!(secret.len(), 64);

	// Every Set-Cookie line survives
	let (_, headers, _) = get(&client, &engine.url("/cookies")).await;
	let cookies: Vec<&str> = headers
		.get_all("set-cookie")
		.iter()
		.filter_map(|v| v.to_str().ok())
		.collect();
	assert_eq!(
		cookies,
		[
			"a=1; Path=/",
			"b=2; Path=/; HttpOnly",
			"c=3; Path=/; Secure"
		]
	);

	// Range requests reach the child and its 206 comes back
	let (status, headers, body) = send(
		&client,
		Request::get(engine.url("/range"))
			.header("range", "bytes=2-5")
			.body(Full::default())
			.unwrap_or_else(|e| panic!("{e}")),
	)
	.await;
	assert_eq!(status, StatusCode::PARTIAL_CONTENT);
	assert_eq!(header(&headers, "content-range"), Some("bytes 2-5/10"));
	assert_eq!(body, "2345");

	// HEAD keeps the length and sends no body
	let (status, headers, body) = send(
		&client,
		Request::head(engine.url("/range"))
			.body(Full::default())
			.unwrap_or_else(|e| panic!("{e}")),
	)
	.await;
	assert_eq!(status, StatusCode::OK);
	assert_eq!(header(&headers, "content-length"), Some("10"));
	assert_eq!(body, "");

	// A large upload streams through
	let upload = vec![b'x'; 8 * 1024 * 1024];
	let (status, _, body) = send(
		&client,
		Request::post(engine.url("/upload"))
			.body(Full::new(Bytes::from(upload)))
			.unwrap_or_else(|e| panic!("{e}")),
	)
	.await;
	assert_eq!(status, StatusCode::OK);
	assert_eq!(body, (8 * 1024 * 1024).to_string());

	// The first chunk arrives before the child has written the second
	let started = Instant::now();
	let response = client
		.request(
			Request::get(engine.url("/stream"))
				.body(Full::default())
				.unwrap_or_else(|e| panic!("{e}")),
		)
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	let mut body = response.into_body();
	let first = body
		.frame()
		.await
		.and_then(Result::ok)
		.and_then(|f| f.into_data().ok())
		.unwrap_or_default();
	assert_eq!(&first[..], b"first;");
	assert!(
		started.elapsed() < Duration::from_millis(800),
		"first chunk took {:?}",
		started.elapsed()
	);
	let rest = body
		.collect()
		.await
		.unwrap_or_else(|e| panic!("{e}"))
		.to_bytes();
	assert_eq!(&rest[..], b"second");
	assert!(started.elapsed() >= Duration::from_millis(900));

	// Health passes through with the security headers; metrics merge both registries
	let (status, headers, body) = get(&client, &engine.url("/healthz")).await;
	assert_eq!(
		(status, body.as_str()),
		(StatusCode::OK, "ok v0.0.0-fake\n")
	);
	assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
	assert_eq!(header(&headers, "strict-transport-security"), None);

	let (status, headers, body) = get(&client, &engine.url("/metrics")).await;
	assert_eq!(status, StatusCode::OK);
	assert_eq!(
		header(&headers, "content-type"),
		Some("text/plain; version=0.0.4")
	);
	assert_eq!(
		body.matches("# TYPE sousvide_http_requests_total counter")
			.count(),
		1,
		"{body}"
	);
	assert!(
		body.contains(
			"sousvide_http_requests_total{method=\"GET\",route=\"/\",status=\"200\"} 3\n"
		),
		"{body}"
	);
	assert!(
		body.contains(
			"sousvide_http_requests_total{method=\"GET\",route=\"/healthz\",status=\"200\"} "
		),
		"{body}"
	);
	assert!(body.contains("sousvide_engine_child_up 1\n"), "{body}");

	// A forwarded scrape is refused without a token (development rule)
	let (status, _, _) = send(
		&client,
		Request::get(engine.url("/metrics"))
			.header("x-forwarded-for", "1.2.3.4")
			.body(Full::default())
			.unwrap_or_else(|e| panic!("{e}")),
	)
	.await;
	assert_eq!(status, StatusCode::NOT_FOUND);

	engine.signal("TERM");
	let (code, output) = engine.wait(Duration::from_secs(20));
	assert_eq!(code, Some(0), "{output}");
	// The child's output passes through, and it got SIGTERM after the engine drained
	assert!(
		output.contains("fake-child: listening on 18011"),
		"{output}"
	);
	assert!(output.contains("fake-child: SIGTERM"), "{output}");
}

#[tokio::test]
async fn answers_502_when_the_child_dies_and_restarts_it() {
	let engine = Engine::start(18020, 18021, &[], None);
	let client = client();
	until_ready(&client, &engine).await;

	// The child exits without answering
	let (status, headers, body) = get(&client, &engine.url("/exit")).await;
	assert_eq!(status, StatusCode::BAD_GATEWAY, "{body}");
	assert_eq!(header(&headers, "cache-control"), Some("no-store"));

	// Until it is back: 503 from the engine, and /healthz says error
	let mut saw_unavailable = false;
	let started = Instant::now();

	loop {
		let (status, headers, body) = get(&client, &engine.url("/echo")).await;

		if status == StatusCode::OK {
			break;
		}

		if status == StatusCode::SERVICE_UNAVAILABLE {
			saw_unavailable = true;
			assert_eq!(header(&headers, "retry-after"), Some("5"));
		} else {
			assert_eq!(status, StatusCode::BAD_GATEWAY, "{body}");
		}

		assert!(
			started.elapsed() < Duration::from_secs(15),
			"child never came back"
		);
		tokio::time::sleep(Duration::from_millis(20)).await;
	}

	assert!(saw_unavailable);
	let (_, _, metrics) = get(&client, &engine.url("/metrics")).await;
	assert!(
		metrics.contains("sousvide_engine_child_restarts_total 1\n"),
		"{metrics}"
	);
	assert!(
		metrics.contains("sousvide_engine_proxy_errors_total{reason=\"upstream\"} 1\n"),
		"{metrics}"
	);
}

#[tokio::test]
async fn health_reports_a_child_that_never_answers() {
	// A child that runs but never listens
	let engine = Engine::start(
		18030,
		18031,
		&[("SOUSVIDE_METRICS_TOKEN", "0123456789abcdef0123456789abcdef")],
		Some("sleep 30".to_owned()),
	);
	let client = client();
	let started = Instant::now();

	let (status, body) = loop {
		if let Ok(Ok(response)) = tokio::time::timeout(
			Duration::from_secs(1),
			client.request(
				Request::get(engine.url("/healthz"))
					.body(Full::default())
					.unwrap_or_else(|e| panic!("{e}")),
			),
		)
		.await
		{
			let status = response.status();
			let body = response
				.into_body()
				.collect()
				.await
				.map_or_else(|_| Bytes::new(), http_body_util::Collected::to_bytes);
			break (status, String::from_utf8_lossy(&body).into_owned());
		}

		assert!(started.elapsed() < Duration::from_secs(10));
		tokio::time::sleep(Duration::from_millis(50)).await;
	};

	assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
	assert!(body.starts_with("error v"), "{body}");

	let (status, _, body) = get(&client, &engine.url("/readyz")).await;
	assert_eq!(
		(status, body.as_str()),
		(StatusCode::SERVICE_UNAVAILABLE, "degraded\n")
	);

	let (status, headers, body) = send(
		&client,
		Request::get(engine.url("/readyz"))
			.header("authorization", "Bearer 0123456789abcdef0123456789abcdef")
			.body(Full::default())
			.unwrap_or_else(|e| panic!("{e}")),
	)
	.await;
	assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
	assert_eq!(
		header(&headers, "content-type"),
		Some("application/json; charset=utf-8")
	);
	assert_eq!(body, r#"{"status":"degraded","checks":{"web":false}}"#);

	let (status, _, body) = get(&client, &engine.url("/anything")).await;
	assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");

	// Metrics need the token now
	let (status, _, _) = get(&client, &engine.url("/metrics")).await;
	assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn drains_in_flight_requests_before_stopping_the_child() {
	let engine = Engine::start(18040, 18041, &[], None);
	let client = client();
	until_ready(&client, &engine).await;

	let streaming = {
		let client = client.clone();
		let url = engine.url("/stream");
		tokio::spawn(async move { get(&client, &url).await })
	};

	tokio::time::sleep(Duration::from_millis(200)).await;
	engine.signal("TERM");

	let (status, _, body) = streaming.await.unwrap_or_else(|e| panic!("{e}"));
	assert_eq!((status, body.as_str()), (StatusCode::OK, "first;second"));

	let (code, output) = engine.wait(Duration::from_secs(20));
	assert_eq!(code, Some(0), "{output}");
	let drained = output
		.find("SIGTERM received")
		.unwrap_or_else(|| panic!("{output}"));
	let stopped = output
		.find("fake-child: SIGTERM")
		.unwrap_or_else(|| panic!("{output}"));
	assert!(drained < stopped, "{output}");
}

#[tokio::test]
async fn migrates_before_the_child_starts_and_checkpoints_after_it_exits() {
	let dir = scratch("migrations");
	let database = dir.join("app.db");
	let database_text = database.display().to_string();
	let folders = std::fs::read_dir(migrations())
		.unwrap_or_else(|e| panic!("{e}"))
		.filter(|entry| {
			entry
				.as_ref()
				.is_ok_and(|entry| entry.path().join("migration.sql").exists())
		})
		.count();

	for boot in 0..2 {
		let engine = Engine::start(
			18710,
			18711,
			&[("SOUSVIDE_DATABASE_PATH", &database_text)],
			None,
		);
		until_ready(&client(), &engine).await;
		engine.signal("TERM");
		let (code, output) = engine.wait(Duration::from_secs(20));

		assert_eq!(code, Some(0), "{output}");
		let migrated = if boot == 0 {
			format!("migrated the database: applied {folders} (")
		} else {
			format!("database is up to date ({folders} migrations)")
		};
		// stdout (the engine's lines) comes before stderr (the child's) in `output`: order is checked
		// within each. The child saw a migrated database and was told the engine owns it; the engine
		// checkpointed after the child exited.
		assert!(output.contains(&migrated), "{output}");
		assert!(
			output.contains(&format!(
				"fake-child: owns \"proxy,images,migrations,jobs:db-maintenance,jobs:session-sweep,jobs:cache-prune,jobs:feed-events-prune,api:hidden,api:subscriptions,api:library,api:account,api:imports,api:invidious-auth\", migrations recorded at start: {folders}"
			)),
			"{output}"
		);
		let child_exited = output
			.find("[engine] web process exited with code 0")
			.unwrap_or_else(|| panic!("{output}"));
		let checkpointed = output
			.find("[engine] checkpointing WAL and closing SQLite")
			.unwrap_or_else(|| panic!("{output}"));
		assert!(child_exited < checkpointed, "{output}");
		assert!(!dir.join("app.db-wal").exists(), "{output}");
	}

	let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_migration_that_fails_stops_the_engine_before_the_child_starts() {
	let dir = scratch("bad-migrations");
	let broken = dir.join("migrations/20260101000000_broken");
	std::fs::create_dir_all(&broken).unwrap_or_else(|e| panic!("{e}"));
	std::fs::write(broken.join("migration.sql"), "NOT SQL;").unwrap_or_else(|e| panic!("{e}"));
	let migrations = dir.join("migrations").display().to_string();
	let engine = Engine::start(
		18712,
		18713,
		&[("SOUSVIDE_MIGRATIONS_PATH", &migrations)],
		None,
	);
	let (code, output) = engine.wait(Duration::from_secs(10));

	assert_eq!(code, Some(1), "{output}");
	assert!(
		output.contains("[engine] cannot migrate the database")
			&& output.contains("migration 20260101000000_broken: statement 1 failed"),
		"{output}"
	);
	assert!(!output.contains("fake-child"), "{output}");
	let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn exits_with_the_childs_code_when_it_fails_at_boot() {
	let engine = Engine::start(
		18050,
		18051,
		&[],
		Some("sh -c 'echo boom >&2; exit 7'".to_owned()),
	);
	let (code, output) = engine.wait(Duration::from_secs(10));

	assert_eq!(code, Some(7), "{output}");
	assert!(output.contains("boom"), "{output}");
}

#[test]
fn rejects_invalid_production_config_like_config_ts() {
	let engine = Engine::start(
		18060,
		18061,
		&[("NODE_ENV", "production"), ("SOUSVIDE_HSTS", "yes")],
		None,
	);
	let (code, output) = engine.wait(Duration::from_secs(10));

	assert_eq!(code, Some(1));
	assert_eq!(
		output,
		"Invalid configuration:\nSOUSVIDE_HSTS: Invalid option: expected one of \"on\"|\"off\"\n"
	);
}

#[test]
fn reports_unreadable_tls_files_like_start_ts() {
	let engine = Engine::start(
		18062,
		18063,
		&[
			("SOUSVIDE_TLS_CERT_PATH", "/nonexistent/cert.pem"),
			("SOUSVIDE_TLS_KEY_PATH", "/nonexistent/key.pem"),
		],
		None,
	);
	let (code, output) = engine.wait(Duration::from_secs(10));

	assert_eq!(code, Some(1));
	assert_eq!(
		output,
		"Invalid configuration:\nSOUSVIDE_TLS_CERT_PATH: cannot read \"/nonexistent/cert.pem\"\n"
	);
}

/// What `sousvide-engine --owned-features` prints and exits with, under `env` alone.
fn owned_features(env: &[(&str, &str)]) -> (Option<i32>, String, String) {
	let output = Command::new(env!("CARGO_BIN_EXE_sousvide-engine"))
		.arg("--owned-features")
		.env_clear()
		.env("PATH", std::env::var("PATH").unwrap_or_default())
		.envs(env.iter().copied())
		.output()
		.unwrap_or_else(|e| panic!("{e}"));

	(
		output.status.code(),
		String::from_utf8_lossy(&output.stdout).into_owned(),
		String::from_utf8_lossy(&output.stderr).into_owned(),
	)
}

/// The image's `sousvide-admin` asks the engine which features it takes over, so it stands down where
/// the engine's child does: the flag prints `SOUSVIDE_ENGINE_OWNS` as the child would get it, and
/// starts nothing.
#[test]
fn prints_the_features_it_owns_for_the_admin_cli() {
	let (code, all, _) = owned_features(&[]);
	assert_eq!(code, Some(0));
	assert!(
		all.starts_with("proxy,images,migrations,jobs:db-maintenance,"),
		"{all}"
	);

	assert_eq!(
		owned_features(&[("SOUSVIDE_ENGINE_FEATURES", "jobs:cache-prune, migrations")]),
		(
			Some(0),
			"jobs:cache-prune,migrations\n".to_owned(),
			String::new()
		)
	);
	assert_eq!(
		owned_features(&[("SOUSVIDE_ENGINE_FEATURES", "none")]),
		(Some(0), "\n".to_owned(), String::new())
	);

	// An environment the engine refuses is refused here too
	let (code, out, err) = owned_features(&[("SOUSVIDE_ENGINE_FEATURES", "nope")]);
	assert_eq!((code, out.as_str()), (Some(1), ""));
	assert!(err.contains("unknown feature \"nope\""), "{err}");
}

fn scratch(name: &str) -> PathBuf {
	let dir = std::env::temp_dir().join(format!(
		"sousvide-engine-test-{}-{name}",
		std::process::id()
	));
	std::fs::create_dir_all(&dir).unwrap_or_else(|e| panic!("{e}"));
	dir
}

#[tokio::test]
#[expect(
	clippy::too_many_lines,
	reason = "one engine walks through TLS, the redirect and HTTP/2 in order"
)]
async fn terminates_tls_sends_hsts_and_redirects_plain_http() {
	let certified = rcgen::generate_simple_self_signed(vec!["localhost".to_owned()])
		.unwrap_or_else(|e| panic!("{e}"));
	let dir = scratch("tls");
	let cert_path = dir.join("cert.pem");
	let key_path = dir.join("key.pem");
	std::fs::write(&cert_path, certified.cert.pem()).unwrap_or_else(|e| panic!("{e}"));
	std::fs::write(&key_path, certified.signing_key.serialize_pem())
		.unwrap_or_else(|e| panic!("{e}"));

	let _engine = Engine::start(
		18070,
		18071,
		&[
			(
				"SOUSVIDE_TLS_CERT_PATH",
				cert_path.to_str().unwrap_or_default(),
			),
			(
				"SOUSVIDE_TLS_KEY_PATH",
				key_path.to_str().unwrap_or_default(),
			),
			("SOUSVIDE_HTTP_REDIRECT_PORT", "18072"),
			("SOUSVIDE_PUBLIC_ORIGIN", "https://localhost:18070"),
		],
		None,
	);

	// The redirect listener: 308 to the public origin, path and query kept
	let plain = client();
	let started = Instant::now();
	let (status, headers, ()) = loop {
		if let Ok(Ok(response)) = tokio::time::timeout(
			Duration::from_secs(1),
			plain.request(
				Request::get("http://127.0.0.1:18072/watch?v=abc")
					.body(Full::default())
					.unwrap_or_else(|e| panic!("{e}")),
			),
		)
		.await
		{
			let (parts, _) = response.into_parts();
			break (parts.status, parts.headers, ());
		}

		assert!(started.elapsed() < Duration::from_secs(10));
		tokio::time::sleep(Duration::from_millis(50)).await;
	};
	assert_eq!(status, StatusCode::PERMANENT_REDIRECT);
	assert_eq!(
		header(&headers, "location"),
		Some("https://localhost:18070/watch?v=abc")
	);

	// HTTPS with the generated certificate trusted
	let mut roots = rustls::RootCertStore::empty();
	roots
		.add(certified.cert.der().clone())
		.unwrap_or_else(|e| panic!("{e}"));
	let tls_config = rustls::ClientConfig::builder_with_provider(Arc::new(
		rustls::crypto::aws_lc_rs::default_provider(),
	))
	.with_safe_default_protocol_versions()
	.unwrap_or_else(|e| panic!("{e}"))
	.with_root_certificates(roots)
	.with_no_client_auth();
	let mut h2_config = tls_config.clone();
	h2_config.alpn_protocols = vec![b"h2".to_vec()];
	let connector = tokio_rustls::TlsConnector::from(Arc::new(tls_config));

	let started = Instant::now();
	let body = loop {
		let attempt = async {
			let tcp = tokio::net::TcpStream::connect(("127.0.0.1", 18070))
				.await
				.ok()?;
			let name = rustls::pki_types::ServerName::try_from("localhost").ok()?;
			let tls = connector.connect(name, tcp).await.ok()?;
			let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(tls))
				.await
				.ok()?;
			tokio::spawn(connection);
			let response = sender
				.send_request(
					Request::get("/echo")
						.header("host", "localhost:18070")
						.body(Full::<Bytes>::default())
						.ok()?,
				)
				.await
				.ok()?;
			let hsts = header(response.headers(), "strict-transport-security").map(str::to_owned);
			let status = response.status();
			let body = response.into_body().collect().await.ok()?.to_bytes();
			Some((status, hsts, String::from_utf8_lossy(&body).into_owned()))
		};

		if let Some((StatusCode::OK, hsts, body)) = attempt.await {
			assert_eq!(hsts.as_deref(), Some("max-age=31536000"));
			break body;
		}

		assert!(
			started.elapsed() < Duration::from_secs(20),
			"HTTPS never answered"
		);
		tokio::time::sleep(Duration::from_millis(100)).await;
	};

	assert!(body.contains("x-forwarded-proto: https\n"), "{body}");

	// HTTP/2: Host comes from :authority, cookie crumbs reach the child as one line
	let tcp = tokio::net::TcpStream::connect(("127.0.0.1", 18070))
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	let name =
		rustls::pki_types::ServerName::try_from("localhost").unwrap_or_else(|e| panic!("{e}"));
	let tls = tokio_rustls::TlsConnector::from(Arc::new(h2_config))
		.connect(name, tcp)
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	assert_eq!(tls.get_ref().1.alpn_protocol(), Some(&b"h2"[..]));
	let (mut sender, connection) =
		hyper::client::conn::http2::handshake(TokioExecutor::new(), TokioIo::new(tls))
			.await
			.unwrap_or_else(|e| panic!("{e}"));
	tokio::spawn(connection);
	let response = sender
		.send_request(
			Request::get("https://localhost:18070/echo")
				.header("cookie", "at=1")
				.header("cookie", "rt=2")
				.body(Full::<Bytes>::default())
				.unwrap_or_else(|e| panic!("{e}")),
		)
		.await
		.unwrap_or_else(|e| panic!("{e}"));
	assert_eq!(response.status(), StatusCode::OK);
	assert_eq!(
		header(response.headers(), "strict-transport-security"),
		Some("max-age=31536000")
	);
	let body = response
		.into_body()
		.collect()
		.await
		.unwrap_or_else(|e| panic!("{e}"))
		.to_bytes();
	let body = String::from_utf8_lossy(&body);
	assert!(body.contains("host: localhost:18070\n"), "{body}");
	assert!(body.contains("cookie: at=1; rt=2\n"), "{body}");

	let _ = std::fs::remove_dir_all(dir);
}

/// The fake child's own command line, as `Engine::start` builds it.
fn fake_child_command() -> String {
	let exe = std::env::current_exe().unwrap_or_else(|e| panic!("{e}"));
	format!(
		"'{}' fake_child --exact --ignored --nocapture --test-threads=1",
		exe.display()
	)
}

/// Polls `/metrics` until `line` is in it.
async fn until_metric(client: &Client, engine: &Engine, line: &str, within: Duration) -> String {
	let started = Instant::now();

	loop {
		let (_, _, metrics) = get(client, &engine.url("/metrics")).await;

		if metrics.contains(line) {
			return metrics;
		}

		assert!(started.elapsed() < within, "no {line:?} in:\n{metrics}");
		tokio::time::sleep(Duration::from_millis(50)).await;
	}
}

#[tokio::test]
async fn restarts_a_child_that_stops_answering() {
	let engine = Engine::start(
		18550,
		18551,
		&[
			("SOUSVIDE_WEB_LIVENESS_INTERVAL_MS", "200"),
			("SOUSVIDE_WEB_LIVENESS_TIMEOUT_MS", "300"),
			("SOUSVIDE_WEB_LIVENESS_FAILURES", "2"),
		],
		None,
	);
	let client = client();
	until_ready(&client, &engine).await;

	// The child keeps running but stops answering, and ignores SIGTERM
	let (status, _, body) = get(&client, &engine.url("/freeze")).await;
	assert_eq!((status, body.as_str()), (StatusCode::OK, "frozen"));

	let metrics = until_metric(
		&client,
		&engine,
		"sousvide_engine_child_hangs_total 1\n",
		Duration::from_secs(10),
	)
	.await;
	assert!(
		metrics.contains("sousvide_engine_child_liveness_failures_total 2\n"),
		"{metrics}"
	);

	// A new child takes over
	until_ready(&client, &engine).await;
	let (status, _, _) = get(&client, &engine.url("/echo")).await;
	assert_eq!(status, StatusCode::OK);
	until_metric(
		&client,
		&engine,
		"sousvide_engine_child_restarts_total 1\n",
		Duration::from_secs(5),
	)
	.await;

	engine.signal("TERM");
	let (code, output) = engine.wait(Duration::from_secs(20));
	assert_eq!(code, Some(0), "{output}");

	let order = [
		"[engine] liveness check 1/2 failed",
		"[engine] liveness check 2/2 failed",
		"[engine] the web process stopped answering (2 liveness checks in a row); stopping it",
		"fake-child: SIGTERM, ignored while frozen",
		"[engine] the web process ignored SIGTERM for 300 ms; killing it",
		"[engine] the web process exited with code 137; restarting in 500 ms",
	];
	let mut from = 0;

	for line in order {
		let at = output[from..]
			.find(line)
			.unwrap_or_else(|| panic!("no {line:?} after byte {from} in:\n{output}"));
		from += at + line.len();
	}
}

#[tokio::test]
async fn keeps_a_child_that_is_busy_but_answering() {
	let engine = Engine::start(
		18552,
		18553,
		&[
			("SOUSVIDE_WEB_LIVENESS_INTERVAL_MS", "100"),
			("SOUSVIDE_WEB_LIVENESS_TIMEOUT_MS", "500"),
			("SOUSVIDE_WEB_LIVENESS_FAILURES", "2"),
		],
		None,
	);
	let client = client();
	until_ready(&client, &engine).await;

	// Slow requests hold their connections for 1.5 s, many times the check interval
	let requests: Vec<_> = (0..48)
		.map(|_| {
			let client = client.clone();
			let url = engine.url("/busy");
			tokio::spawn(async move { get(&client, &url).await })
		})
		.collect();

	for request in requests {
		let (status, _, body) = request.await.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!((status, body.as_str()), (StatusCode::OK, "done"));
	}

	let (_, _, metrics) = get(&client, &engine.url("/metrics")).await;
	assert!(
		!metrics.contains("\nsousvide_engine_child_liveness_failures_total "),
		"{metrics}"
	);
	assert!(
		!metrics.contains("\nsousvide_engine_child_restarts_total "),
		"{metrics}"
	);
}

#[tokio::test]
async fn leaves_a_slow_starting_child_alone() {
	// The child takes 1.5 s to listen; the checks would fail at once if they ran before it answered
	let engine = Engine::start(
		18554,
		18555,
		&[
			("SOUSVIDE_WEB_LIVENESS_INTERVAL_MS", "100"),
			("SOUSVIDE_WEB_LIVENESS_TIMEOUT_MS", "100"),
			("SOUSVIDE_WEB_LIVENESS_FAILURES", "1"),
		],
		Some(format!(
			"/bin/sh -c \"sleep 1.5; exec {}\"",
			fake_child_command()
		)),
	);
	let client = client();
	until_ready(&client, &engine).await;
	tokio::time::sleep(Duration::from_millis(500)).await;

	let (status, _, _) = get(&client, &engine.url("/echo")).await;
	assert_eq!(status, StatusCode::OK);
	let (_, _, metrics) = get(&client, &engine.url("/metrics")).await;
	assert!(
		!metrics.contains("\nsousvide_engine_child_restarts_total "),
		"{metrics}"
	);
	assert!(
		!metrics.contains("\nsousvide_engine_child_hangs_total "),
		"{metrics}"
	);
}
