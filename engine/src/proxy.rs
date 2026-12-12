//! The streaming reverse proxy to the Bun child, and the client the engine uses for its own calls to
//! the child (readiness probes, health checks, metrics scrapes).
//!
//! Bodies stream both ways without buffering. Hop-by-hop headers are dropped in both directions; the
//! rest, `Set-Cookie` lines included, pass through as they are. Every forwarded request carries the
//! per-boot secret in `X-Sousvide-Engine` and the engine's view of the client in `X-Forwarded-For`,
//! `X-Forwarded-Proto` and `X-Forwarded-Host`, replacing whatever the client sent under those names.

use std::time::Duration;

use axum::body::Body;
use bytes::Bytes;
use http::header::{self, HeaderMap, HeaderName, HeaderValue};
use http::uri::{Authority, PathAndQuery, Scheme};
use http::{Request, Response, StatusCode, Uri, Version};
use http_body_util::BodyExt as _;
use hyper::body::Incoming;
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::{TokioExecutor, TokioTimer};

use crate::forwarding::{TrustList, client_ip};
use crate::metrics::{Metrics, PROXY_ERRORS};

/// The header that proves a request came from this engine.
pub const ENGINE_HEADER: &str = "x-sousvide-engine";
/// Marks the engine's own health probes, which the child leaves out of its request metrics.
pub const PROBE_HEADER: &str = "x-sousvide-probe";

/// Headers that describe one connection rather than the message (RFC 9110 section 7.6.1), plus the
/// non-standard ones proxies conventionally drop.
const HOP_BY_HOP: [&str; 7] = [
	"connection",
	"keep-alive",
	"proxy-connection",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
];

/// Security headers the TS middleware puts on every response it handles, which the engine adds to
/// the responses it makes itself.
pub const SECURITY_HEADERS: [(&str, &str); 4] = [
	("referrer-policy", "same-origin"),
	(
		"permissions-policy",
		"interest-cohort=(), browsing-topics=()",
	),
	("x-content-type-options", "nosniff"),
	("cross-origin-opener-policy", "same-origin"),
];

/// Adds [`SECURITY_HEADERS`] to a response the engine made.
pub fn secure(response: &mut Response<Body>) {
	for (name, value) in SECURITY_HEADERS {
		response.headers_mut().insert(
			HeaderName::from_static(name),
			HeaderValue::from_static(value),
		);
	}
}

/// Removes hop-by-hop headers, including any a `Connection` header names.
pub fn strip_hop_by_hop(headers: &mut HeaderMap) {
	let named: Vec<HeaderName> = headers
		.get_all(header::CONNECTION)
		.iter()
		.filter_map(|value| value.to_str().ok())
		.flat_map(|value| value.split(','))
		.filter_map(|token| HeaderName::from_bytes(token.trim().as_bytes()).ok())
		.collect();

	for name in named {
		headers.remove(name);
	}

	for name in HOP_BY_HOP {
		headers.remove(name);
	}
}

/// What the engine tells the child about a request it forwards.
#[derive(Debug, Clone, Copy)]
pub struct Forwarding<'a> {
	pub secret: &'a str,
	/// The client address, derived with `SOUSVIDE_TRUST_PROXY` ([`client_ip`]).
	pub client: &'a str,
	/// `https` when the engine terminated TLS, else `http`.
	pub proto: &'a str,
}

/// Rewrites a client's request headers for the child: hop-by-hop headers out, the forwarding headers
/// and the secret in. Keeps `Host`, adding it from the target when an HTTP/2 client sent only
/// `:authority`.
pub fn forward_headers(
	headers: &mut HeaderMap,
	uri: &Uri,
	forwarding: Forwarding<'_>,
) -> Result<(), http::Error> {
	strip_hop_by_hop(headers);
	headers.remove(PROBE_HEADER);
	join_cookies(headers)?;

	if !headers.contains_key(header::HOST)
		&& let Some(authority) = uri.authority()
	{
		headers.insert(header::HOST, HeaderValue::from_str(authority.as_str())?);
	}

	let host = headers.get(header::HOST).cloned();

	headers.insert(ENGINE_HEADER, HeaderValue::from_str(forwarding.secret)?);
	headers.insert("x-forwarded-for", HeaderValue::from_str(forwarding.client)?);
	headers.insert(
		"x-forwarded-proto",
		HeaderValue::from_str(forwarding.proto)?,
	);

	match host {
		Some(host) => headers.insert("x-forwarded-host", host),
		None => headers.remove("x-forwarded-host"),
	};

	Ok(())
}

/// HTTP/2 clients may split `Cookie` into one field per cookie; HTTP/1.1 allows one line, so they
/// are joined with `; ` before the request goes on (RFC 9113 section 8.2.3).
fn join_cookies(headers: &mut HeaderMap) -> Result<(), http::Error> {
	if headers.get_all(header::COOKIE).iter().count() < 2 {
		return Ok(());
	}

	let joined = headers
		.get_all(header::COOKIE)
		.iter()
		.map(HeaderValue::as_bytes)
		.collect::<Vec<_>>()
		.join(&b"; "[..]);

	headers.insert(header::COOKIE, HeaderValue::from_bytes(&joined)?);
	Ok(())
}

/// Every `X-Forwarded-For` line joined with `, `, as `Headers.get` joins repeated headers.
#[must_use]
pub fn forwarded_for(headers: &HeaderMap) -> Option<String> {
	let values: Vec<&str> = headers
		.get_all("x-forwarded-for")
		.iter()
		.filter_map(|value| value.to_str().ok())
		.collect();

	(!values.is_empty()).then(|| values.join(", "))
}

/// The child's address and the pooled client that reaches it.
#[derive(Debug, Clone)]
pub struct Upstream {
	client: Client<HttpConnector, Body>,
	port: u16,
	/// `127.0.0.1:<port>`: the `Host` of the engine's own requests and the authority of every
	/// forwarded request's URI.
	authority: Authority,
	secret: String,
}

impl Upstream {
	#[must_use]
	pub fn new(port: u16, secret: String) -> Self {
		let mut connector = HttpConnector::new();
		connector.set_nodelay(true);
		connector.set_connect_timeout(Some(Duration::from_secs(5)));

		// Node closes an idle keep-alive connection after 5 s; dropping ours sooner keeps a request
		// from landing on a connection the child is closing.
		let client = Client::builder(TokioExecutor::new())
			.pool_timer(TokioTimer::new())
			.pool_idle_timeout(Duration::from_secs(3))
			.pool_max_idle_per_host(256)
			.build(connector);

		let authority = Authority::try_from(format!("127.0.0.1:{port}"))
			.unwrap_or_else(|_| Authority::from_static("127.0.0.1"));

		Self {
			client,
			port,
			authority,
			secret,
		}
	}

	/// The child's loopback port.
	#[must_use]
	pub fn port(&self) -> u16 {
		self.port
	}

	/// The per-boot secret the child checks in `X-Sousvide-Engine`.
	#[must_use]
	pub fn secret(&self) -> &str {
		&self.secret
	}

	/// The child's URI for a path: built from parts, so forwarding a request copies its path and
	/// query once instead of formatting and parsing a whole URL.
	fn uri(&self, path_and_query: PathAndQuery) -> Result<Uri, http::Error> {
		Uri::builder()
			.scheme(Scheme::HTTP)
			.authority(self.authority.clone())
			.path_and_query(path_and_query)
			.build()
	}

	/// A `GET` of the engine's own to the child, carrying the secret, with a deadline for the whole
	/// response. `probe` marks it as a health probe the child leaves out of its metrics.
	pub async fn get(
		&self,
		path: &str,
		extra: &[(HeaderName, HeaderValue)],
		probe: bool,
		deadline: Duration,
	) -> Result<(StatusCode, HeaderMap, Bytes), String> {
		let path = PathAndQuery::try_from(path).map_err(|e| e.to_string())?;
		let mut request = Request::builder()
			.uri(self.uri(path).map_err(|e| e.to_string())?)
			.header(header::HOST, self.authority.as_str())
			.header(ENGINE_HEADER, &self.secret)
			.body(Body::empty())
			.map_err(|e| e.to_string())?;

		if probe {
			request
				.headers_mut()
				.insert(PROBE_HEADER, HeaderValue::from_static("1"));
		}

		for (name, value) in extra {
			request.headers_mut().insert(name.clone(), value.clone());
		}

		let exchange = async {
			let response = self
				.client
				.request(request)
				.await
				.map_err(|e| e.to_string())?;
			let (parts, body) = response.into_parts();
			let bytes = body.collect().await.map_err(|e| e.to_string())?.to_bytes();

			Ok::<_, String>((parts.status, parts.headers, bytes))
		};

		tokio::time::timeout(deadline, exchange)
			.await
			.map_err(|_| "timed out".to_owned())?
	}

	/// Forwards a client's request and streams the child's answer back. Answers 502 itself when the
	/// child can't be reached.
	pub async fn forward(
		&self,
		request: Request<Body>,
		peer: &str,
		trust: &TrustList,
		proto: &str,
		metrics: &Metrics,
	) -> Response<Body> {
		let (mut parts, body) = request.into_parts();
		let forwarded = forwarded_for(&parts.headers);
		let client = client_ip(peer, forwarded.as_deref(), trust);
		let path = parts
			.uri
			.path_and_query()
			.cloned()
			.unwrap_or_else(|| PathAndQuery::from_static("/"));

		let prepared = forward_headers(
			&mut parts.headers,
			&parts.uri,
			Forwarding {
				secret: &self.secret,
				client,
				proto,
			},
		)
		.and_then(|()| self.uri(path.clone()));

		let uri = match prepared {
			Ok(uri) => uri,
			Err(error) => {
				eprintln!("[engine] cannot forward {path}: {error}");
				return error_response(StatusCode::BAD_REQUEST, "Bad request.\n");
			}
		};

		parts.uri = uri;
		// The connection to the child is HTTP/1.1, whatever the client spoke
		parts.version = Version::HTTP_11;

		match self.client.request(Request::from_parts(parts, body)).await {
			Ok(response) => relay(response),
			Err(error) => {
				eprintln!("[engine] the web process did not answer {path}: {error}");
				metrics.inc(PROXY_ERRORS, &[("reason", "upstream")], 1.0);
				error_response(
					StatusCode::BAD_GATEWAY,
					"Bad gateway: the web process did not answer.\n",
				)
			}
		}
	}
}

/// The child's response as the engine sends it on: same status and headers minus hop-by-hop ones,
/// body streamed.
#[must_use]
pub fn relay(response: Response<Incoming>) -> Response<Body> {
	let (mut parts, body) = response.into_parts();
	strip_hop_by_hop(&mut parts.headers);
	parts.version = Version::HTTP_11;

	Response::from_parts(parts, Body::new(body))
}

/// The answer while the child is starting or restarting.
#[must_use]
pub fn unavailable_response(metrics: &Metrics) -> Response<Body> {
	metrics.inc(PROXY_ERRORS, &[("reason", "unavailable")], 1.0);
	let mut response = error_response(
		StatusCode::SERVICE_UNAVAILABLE,
		"Unavailable: the web process is starting.\n",
	);
	response
		.headers_mut()
		.insert(header::RETRY_AFTER, HeaderValue::from_static("5"));
	response
}

/// A small plain-text answer of the engine's own, never cached.
#[must_use]
pub fn error_response(status: StatusCode, body: &'static str) -> Response<Body> {
	let mut response = Response::new(Body::from(body));
	*response.status_mut() = status;
	let headers = response.headers_mut();
	headers.insert(
		header::CONTENT_TYPE,
		HeaderValue::from_static("text/plain; charset=utf-8"),
	);
	headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
	secure(&mut response);
	response
}

#[cfg(test)]
mod tests {
	use super::*;

	fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
		let mut map = HeaderMap::new();

		for (name, value) in pairs {
			map.append(
				HeaderName::from_bytes(name.as_bytes()).unwrap_or_else(|e| panic!("{e}")),
				HeaderValue::from_str(value).unwrap_or_else(|e| panic!("{e}")),
			);
		}

		map
	}

	fn value<'a>(map: &'a HeaderMap, name: &str) -> Option<&'a str> {
		map.get(name).and_then(|v| v.to_str().ok())
	}

	#[test]
	fn strips_hop_by_hop_headers_and_those_connection_names() {
		let mut map = headers(&[
			("connection", "keep-alive, x-private"),
			("keep-alive", "timeout=5"),
			("x-private", "1"),
			("transfer-encoding", "chunked"),
			("te", "trailers"),
			("upgrade", "h2c"),
			("content-type", "text/html"),
			("set-cookie", "a=1"),
			("set-cookie", "b=2"),
		]);
		strip_hop_by_hop(&mut map);

		let mut names: Vec<&str> = map.keys().map(HeaderName::as_str).collect();
		names.sort_unstable();
		assert_eq!(names, ["content-type", "set-cookie"]);
		assert_eq!(map.get_all("set-cookie").iter().count(), 2);
	}

	#[test]
	fn replaces_forwarding_headers_and_the_secret() {
		let mut map = headers(&[
			("host", "svid.example.com"),
			("x-forwarded-for", "6.6.6.6"),
			("x-forwarded-proto", "https"),
			("x-forwarded-host", "evil.example"),
			("x-sousvide-engine", "guess"),
			("x-sousvide-probe", "1"),
			("cookie", "at=1"),
		]);
		let uri: Uri = "/watch?v=1".parse().unwrap_or_else(|e| panic!("{e}"));
		forward_headers(
			&mut map,
			&uri,
			Forwarding {
				secret: "s3cret",
				client: "9.9.9.9",
				proto: "http",
			},
		)
		.unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(value(&map, "x-sousvide-engine"), Some("s3cret"));
		assert_eq!(value(&map, "x-forwarded-for"), Some("9.9.9.9"));
		assert_eq!(map.get_all("x-forwarded-for").iter().count(), 1);
		assert_eq!(value(&map, "x-forwarded-proto"), Some("http"));
		assert_eq!(value(&map, "x-forwarded-host"), Some("svid.example.com"));
		assert_eq!(value(&map, "host"), Some("svid.example.com"));
		assert_eq!(value(&map, "cookie"), Some("at=1"));
		assert!(!map.contains_key("x-sousvide-probe"));
	}

	#[test]
	fn takes_host_from_an_http2_authority() {
		let mut map = HeaderMap::new();
		let uri: Uri = "https://svid.example.com/"
			.parse()
			.unwrap_or_else(|e| panic!("{e}"));
		forward_headers(
			&mut map,
			&uri,
			Forwarding {
				secret: "s",
				client: "1.2.3.4",
				proto: "https",
			},
		)
		.unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(value(&map, "host"), Some("svid.example.com"));
		assert_eq!(value(&map, "x-forwarded-host"), Some("svid.example.com"));
	}

	#[test]
	fn joins_http2_cookie_crumbs_into_one_line() {
		let mut map = headers(&[
			("cookie", "at=1"),
			("cookie", "rt=2"),
			("cookie", "theme=dark"),
		]);
		let uri: Uri = "/".parse().unwrap_or_else(|e| panic!("{e}"));
		forward_headers(
			&mut map,
			&uri,
			Forwarding {
				secret: "s",
				client: "1.2.3.4",
				proto: "https",
			},
		)
		.unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(map.get_all("cookie").iter().count(), 1);
		assert_eq!(value(&map, "cookie"), Some("at=1; rt=2; theme=dark"));
	}

	#[test]
	fn joins_repeated_forwarded_for_lines() {
		let map = headers(&[
			("x-forwarded-for", "1.1.1.1"),
			("x-forwarded-for", "2.2.2.2, 3.3.3.3"),
		]);

		assert_eq!(
			forwarded_for(&map).as_deref(),
			Some("1.1.1.1, 2.2.2.2, 3.3.3.3")
		);
		assert_eq!(forwarded_for(&HeaderMap::new()), None);
	}

	#[test]
	fn error_responses_carry_the_security_headers() {
		let response = error_response(StatusCode::BAD_GATEWAY, "x");

		assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
		assert_eq!(
			value(response.headers(), "x-content-type-options"),
			Some("nosniff")
		);
		assert_eq!(value(response.headers(), "cache-control"), Some("no-store"));
	}
}
