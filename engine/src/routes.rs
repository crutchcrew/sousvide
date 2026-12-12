//! The routes the engine answers itself (`/metrics`, `/healthz`, `/readyz`), and the catch-all that
//! forwards everything else to the child.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use axum::Router;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::routing::{any, get, post};
use bytes::Bytes;
use http::header::{self, HeaderMap, HeaderName, HeaderValue};
use http::{Response, StatusCode};
use tokio::sync::watch;

use sousvide_engine::api::{Api, Outcome as ApiOutcome};
use sousvide_engine::db::Database;
use sousvide_engine::images::{Handled, ImageRequest, ImageService};
use sousvide_engine::jobs::Runner;
use sousvide_engine::media::{Media, Outcome};

use crate::config::Config;
use crate::forwarding::{constant_time_eq, is_loopback_peer};
use crate::metrics::{
	CHILD_UP, HTTP_DURATION, HTTP_REQUESTS, JOB_CONSECUTIVE_FAILURES, JOB_FAILURES,
	JOB_LAST_DURATION, JOB_RUNNING, JOB_RUNS, Metrics, PROXY_BYTES, PROXY_STREAMS, SQLITE_BYTES,
	SQLITE_WAL_BYTES, merge,
};
use crate::proxy::{Upstream, secure, strip_hop_by_hop, unavailable_response};
use crate::supervisor::ChildStatus;

const CHILD_DEADLINE: Duration = Duration::from_secs(5);

/// The socket peer of a request, as Node would print it.
#[derive(Debug, Clone)]
pub struct Peer(pub String);

pub struct App {
	pub config: Arc<Config>,
	pub upstream: Upstream,
	pub metrics: Arc<Metrics>,
	pub status: watch::Receiver<ChildStatus>,
	/// The app's version, for `/healthz` when the child can't answer.
	pub version: String,
	/// `https` when the engine terminates TLS.
	pub proto: &'static str,
	/// The image routes, when the engine serves the `images` feature.
	pub images: Option<Arc<ImageService>>,
	/// The media routes, with the `proxy` feature.
	pub media: Option<Media>,
	/// The API routes of the `api:<area>` features.
	pub api: Option<Api>,
	/// The database, when the engine owns it (the `migrations` feature): `/metrics` reports its size.
	pub owned_database: Option<Database>,
	/// The job runner, when the engine runs any job (`jobs:<name>` features).
	pub jobs: Option<Runner>,
	/// `SOUSVIDE_BENCH=1`: the bench-only routes are on.
	pub bench: bool,
}

impl App {
	fn ready(&self) -> bool {
		*self.status.borrow() == ChildStatus::Ready
	}
}

pub fn router(app: Arc<App>) -> Router {
	let mut router = Router::new()
		.route("/metrics", get(metrics).fallback(proxy))
		.route("/healthz", get(healthz).fallback(proxy))
		.route("/readyz", get(readyz).fallback(proxy));

	if app.images.is_some() {
		for path in [
			"/_image",
			"/vi/{*rest}",
			"/ggpht/{*rest}",
			"/img/{*rest}",
			"/avatars/{*rest}",
		] {
			router = router.route(path, any(images));
		}
	}

	if app.bench && app.jobs.is_some() {
		router = router.route(BENCH_JOBS_ROUTE, post(bench_job).fallback(proxy));
	}

	router.fallback(proxy).with_state(app)
}

/// `POST /api/bench/jobs/<name>`, as axum matches it.
const BENCH_JOBS_ROUTE: &str = "/api/bench/jobs/{name}";

/// `HttpError(404, 'NOT_FOUND', 'No such job')` as `route.authorized` renders it.
const NO_SUCH_JOB: &str = r#"{"error":{"code":"NOT_FOUND","message":"No such job"}}"#;

/// `POST /api/bench/jobs/<name>` (`SOUSVIDE_BENCH=1` only) for a job the engine runs: runs it now and
/// answers its stats once it finished, as `src/pages/api/bench/jobs/[name].ts` does for Bun's jobs.
/// Same rules: the middleware's CSRF check and a signed-in user, else Bun answers (its 401 or 403).
/// A job the engine doesn't run goes to Bun, which runs it or answers 404.
async fn bench_job(State(app): State<Arc<App>>, request: Request) -> Response<Body> {
	let name = request
		.uri()
		.path()
		.strip_prefix("/api/bench/jobs/")
		.unwrap_or("")
		.to_owned();

	let (Some(jobs), Some(media)) = (app.jobs.clone(), app.media.as_ref()) else {
		return proxy(State(app), request).await;
	};

	if !jobs.has(&name) {
		return proxy(State(app), request).await;
	}

	let started = Instant::now();
	let (parts, body) = request.into_parts();

	if media.signed_in_user(&parts, app.proto).await.is_none() {
		return proxy(State(app), Request::from_parts(parts, body)).await;
	}

	drop(body);

	let mut response = match jobs.run_now(&name).await {
		Some(stats) => text(
			StatusCode::OK,
			"application/json;charset=utf-8",
			stats.to_json().to_string(),
		),
		None => text(
			StatusCode::NOT_FOUND,
			"application/json;charset=utf-8",
			NO_SUCH_JOB.to_owned(),
		),
	};
	response
		.headers_mut()
		.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
	let response = media.finish_api(response, parts.uri.path(), &parts.headers);

	record(
		&app,
		"/api/bench/jobs/[name]",
		parts.method.as_str(),
		started,
		&response,
	);
	response
}

fn peer(request: &Request) -> String {
	request
		.extensions()
		.get::<Peer>()
		.map_or_else(String::new, |peer| peer.0.clone())
}

async fn proxy(State(app): State<Arc<App>>, request: Request) -> Response<Body> {
	let peer = peer(&request);

	// The media routes answer on their own; what they give back goes to the child like any request
	let request = match &app.media {
		Some(media) => match media.handle(request, &peer, app.proto).await {
			Outcome::Response(response) => return response,
			Outcome::Forward(request) => request,
		},
		None => request,
	};

	// The API routes of the enabled areas, likewise
	let request = match &app.api {
		Some(api) => match api.handle(request, &peer, app.proto).await {
			ApiOutcome::Response(response) => return response,
			ApiOutcome::Forward(request) => request,
		},
		None => request,
	};

	if !app.ready() {
		return unavailable_response(&app.metrics);
	}

	app.upstream
		.forward(
			request,
			&peer,
			&app.config.trust_proxy,
			app.proto,
			&app.metrics,
		)
		.await
}

/// The image routes (`images` feature): answered by the engine, or forwarded when Bun must answer.
async fn images(State(app): State<Arc<App>>, request: Request) -> Response<Body> {
	let Some(images) = app.images.clone() else {
		return proxy(State(app), request).await;
	};

	let started = Instant::now();
	let peer = peer(&request);
	let client = app
		.config
		.trust_proxy
		.client_ip_for(&peer, request.headers());
	let (parts, body) = request.into_parts();

	let handled = images
		.handle(ImageRequest {
			method: &parts.method,
			uri: &parts.uri,
			headers: &parts.headers,
			client_ip: &client,
		})
		.await;

	match handled {
		Handled::Respond { response, route } => {
			record(&app, route, parts.method.as_str(), started, &response);
			response
		}
		Handled::Forward => proxy(State(app), Request::from_parts(parts, body)).await,
	}
}

fn bearer_matches(token: Option<&str>, headers: &HeaderMap) -> bool {
	token.is_some_and(|token| {
		let authorization = headers
			.get(header::AUTHORIZATION)
			.map_or(&b""[..], HeaderValue::as_bytes);

		constant_time_eq(format!("Bearer {token}").as_bytes(), authorization)
	})
}

/// Who may scrape, exactly as `src/pages/metrics.ts` decides it.
fn metrics_allowed(config: &Config, headers: &HeaderMap, peer: &str) -> bool {
	if config.metrics_token.is_some() {
		return bearer_matches(config.metrics_token.as_deref(), headers);
	}

	if config.production {
		// Production never trusts the connection's address: SOUSVIDE_METRICS_TOKEN is required.
		return false;
	}

	// A reverse proxy on the same host also connects from loopback; requests it forwards carry
	// forwarding headers, so only direct local scrapes get in without a token.
	let forwarded = ["forwarded", "x-forwarded-for", "x-real-ip"]
		.iter()
		.any(|name| headers.contains_key(*name));

	!forwarded && is_loopback_peer(peer)
}

/// `GET /metrics`: the child's series with the engine's merged in. Like the TS route it skips the
/// request metrics and the security headers.
async fn metrics(State(app): State<Arc<App>>, request: Request) -> Response<Body> {
	if !metrics_allowed(&app.config, request.headers(), &peer(&request)) {
		let mut response = Response::new(Body::empty());
		*response.status_mut() = StatusCode::NOT_FOUND;
		response
			.headers_mut()
			.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
		return response;
	}

	let mut child = String::new();

	if app.ready() {
		// The child applies the same rule: the token when one is set, else a direct loopback scrape
		let authorization: Vec<(HeaderName, HeaderValue)> = app
			.config
			.metrics_token
			.as_ref()
			.and_then(|token| HeaderValue::from_str(&format!("Bearer {token}")).ok())
			.map(|value| (header::AUTHORIZATION, value))
			.into_iter()
			.collect();

		match app
			.upstream
			.get("/metrics", &authorization, false, CHILD_DEADLINE)
			.await
		{
			Ok((StatusCode::OK, _, body)) => child = String::from_utf8_lossy(&body).into_owned(),
			Ok((status, _, _)) => {
				eprintln!("[engine] the web process refused the metrics scrape: {status}");
			}
			Err(error) => eprintln!("[engine] cannot scrape the web process's metrics: {error}"),
		}
	}

	app.metrics
		.set(CHILD_UP, &[], if app.ready() { 1.0 } else { 0.0 });

	if let Some(media) = &app.media {
		let stats = media.stats();
		#[expect(
			clippy::cast_precision_loss,
			reason = "Prometheus samples are doubles, as in metrics.ts"
		)]
		let (bytes, streams) = (
			stats.bytes.load(Ordering::Relaxed) as f64,
			stats.streams.load(Ordering::Relaxed) as f64,
		);
		app.metrics.set(PROXY_BYTES, &[], bytes);
		app.metrics.set(PROXY_STREAMS, &[], streams);
	}

	if let Some(database) = &app.owned_database {
		let sizes = database.file_sizes().await;
		#[expect(
			clippy::cast_precision_loss,
			reason = "Prometheus samples are doubles, as in metrics.ts"
		)]
		let (database, wal) = (sizes.database as f64, sizes.wal as f64);
		app.metrics.set(SQLITE_BYTES, &[], database);
		app.metrics.set(SQLITE_WAL_BYTES, &[], wal);
	}

	if let Some(jobs) = &app.jobs {
		job_metrics(&app.metrics, jobs);
	}

	let mut response = Response::new(Body::from(merge(&child, &app.metrics.render())));
	let headers = response.headers_mut();
	headers.insert(
		header::CONTENT_TYPE,
		HeaderValue::from_static("text/plain; version=0.0.4"),
	);
	headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
	response
}

/// `runner.ts`'s collector: each job's stats as the `sousvide_job_*` series, and the counters the jobs
/// reported.
#[expect(
	clippy::cast_precision_loss,
	reason = "Prometheus samples are doubles, as in metrics.ts"
)]
fn job_metrics(metrics: &Metrics, jobs: &Runner) {
	for (job, stats) in jobs.stats() {
		let labels = [("job", job.as_str())];
		metrics.set(JOB_RUNS, &labels, stats.runs as f64);
		metrics.set(JOB_FAILURES, &labels, stats.failures as f64);
		metrics.set(
			JOB_CONSECUTIVE_FAILURES,
			&labels,
			stats.consecutive_failures as f64,
		);
		metrics.set(
			JOB_LAST_DURATION,
			&labels,
			stats.last_duration_ms.unwrap_or(0) as f64 / 1000.0,
		);
		metrics.set(JOB_RUNNING, &labels, f64::from(u8::from(stats.running)));
	}

	for (name, labels, value) in jobs.counters() {
		let labels: Vec<(&str, &str)> = labels
			.iter()
			.map(|(key, value)| (*key, value.as_str()))
			.collect();
		metrics.set(name, &labels, value as f64);
	}
}

/// The child's answer to a probe, sent on as it came.
fn probed(status: StatusCode, mut headers: HeaderMap, body: Bytes) -> Response<Body> {
	strip_hop_by_hop(&mut headers);
	headers.remove(header::CONTENT_LENGTH);
	let mut response = Response::new(Body::from(body));
	*response.status_mut() = status;
	*response.headers_mut() = headers;
	response
}

fn text(status: StatusCode, content_type: &'static str, body: String) -> Response<Body> {
	let mut response = Response::new(Body::from(body));
	*response.status_mut() = status;
	response
		.headers_mut()
		.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
	response
}

fn record(app: &App, route: &str, method: &str, started: Instant, response: &Response<Body>) {
	let status = response.status().as_u16().to_string();
	app.metrics.inc(
		HTTP_REQUESTS,
		&[("route", route), ("method", method), ("status", &status)],
		1.0,
	);
	app.metrics.observe(
		HTTP_DURATION,
		&[("route", route)],
		started.elapsed().as_secs_f64(),
	);
}

/// `GET /healthz`: the child's liveness answer (`ok v…` when its database is reachable), or
/// `error v…` with 503 when the child itself isn't answering.
async fn healthz(State(app): State<Arc<App>>, request: Request) -> Response<Body> {
	let started = Instant::now();
	let down = || {
		text(
			StatusCode::SERVICE_UNAVAILABLE,
			"text/plain; charset=utf-8",
			format!("error v{}\n", app.version),
		)
	};

	let mut response = if app.ready() {
		match app
			.upstream
			.get("/healthz", &[], true, CHILD_DEADLINE)
			.await
		{
			Ok((status, headers, body)) => probed(status, headers, body),
			Err(error) => {
				eprintln!("[engine] /healthz: the web process did not answer: {error}");
				down()
			}
		}
	} else {
		down()
	};

	secure(&mut response);
	record(
		&app,
		"/healthz",
		request.method().as_str(),
		started,
		&response,
	);
	response
}

/// `GET /readyz`: the child's readiness answer, with its details for a metrics-token holder; when
/// the child isn't answering, `degraded` with 503 and a `web: false` check.
async fn readyz(State(app): State<Arc<App>>, request: Request) -> Response<Body> {
	let started = Instant::now();
	// The child decides on details itself from the same token
	let authorization: Vec<(HeaderName, HeaderValue)> = request
		.headers()
		.get(header::AUTHORIZATION)
		.map(|value| (header::AUTHORIZATION, value.clone()))
		.into_iter()
		.collect();

	let answer = if app.ready() {
		app.upstream
			.get("/readyz", &authorization, true, CHILD_DEADLINE)
			.await
			.inspect_err(|error| {
				eprintln!("[engine] /readyz: the web process did not answer: {error}");
			})
			.ok()
	} else {
		None
	};

	let mut response = answer.map_or_else(
		|| {
			let details = bearer_matches(app.config.metrics_token.as_deref(), request.headers());
			let mut response = if details {
				text(
					StatusCode::SERVICE_UNAVAILABLE,
					"application/json; charset=utf-8",
					r#"{"status":"degraded","checks":{"web":false}}"#.to_owned(),
				)
			} else {
				text(
					StatusCode::SERVICE_UNAVAILABLE,
					"text/plain; charset=utf-8",
					"degraded\n".to_owned(),
				)
			};
			response
				.headers_mut()
				.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
			response
		},
		|(status, headers, body)| probed(status, headers, body),
	);

	secure(&mut response);
	record(
		&app,
		"/readyz",
		request.method().as_str(),
		started,
		&response,
	);
	response
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::config::{Env, parse_with_warnings};

	fn config(pairs: &[(&str, &str)]) -> Config {
		let env: Env = pairs
			.iter()
			.map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
			.collect();
		parse_with_warnings(&env).map_or_else(|e| panic!("{e}"), |(config, _)| config)
	}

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

	const TOKEN: &str = "0123456789abcdef0123456789abcdef";

	#[test]
	fn metrics_need_the_token_when_one_is_set() {
		let config = config(&[("SOUSVIDE_METRICS_TOKEN", TOKEN)]);
		let bearer = format!("Bearer {TOKEN}");

		assert!(metrics_allowed(
			&config,
			&headers(&[("authorization", &bearer)]),
			"9.9.9.9"
		));
		assert!(!metrics_allowed(&config, &headers(&[]), "127.0.0.1"));
		assert!(!metrics_allowed(
			&config,
			&headers(&[("authorization", "Bearer nope")]),
			"127.0.0.1"
		));
	}

	#[test]
	fn production_metrics_without_a_token_are_closed() {
		let config = config(&[("NODE_ENV", "production")]);

		assert!(!metrics_allowed(&config, &headers(&[]), "127.0.0.1"));
	}

	#[test]
	fn development_metrics_admit_only_direct_loopback_scrapes() {
		let config = config(&[]);

		assert!(metrics_allowed(&config, &headers(&[]), "127.0.0.1"));
		assert!(metrics_allowed(&config, &headers(&[]), "::1"));
		assert!(metrics_allowed(&config, &headers(&[]), "::ffff:127.0.0.1"));
		assert!(!metrics_allowed(&config, &headers(&[]), "10.0.0.1"));

		for forwarded in ["forwarded", "x-forwarded-for", "x-real-ip"] {
			assert!(!metrics_allowed(
				&config,
				&headers(&[(forwarded, "1.2.3.4")]),
				"127.0.0.1"
			));
		}
	}
}
