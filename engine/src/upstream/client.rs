//! The engine's HTTP client for upstream hosts (googlevideo, youtube.com, ytimg), ported from
//! `packages/app/src/server/upstream-fetch.ts`.
//!
//! - **IPv4 only.** googlevideo stream URLs are locked to the address that asked for them (`ip=` in
//!   the URL), and the player data is fetched by Bun over IPv4 (`family: 4`). Every connection this
//!   client opens resolves A records only, so the media requests leave from the same family.
//! - **HTTP/1.1 with keep-alive**, as `node:https`'s `Agent({ keepAlive: true })`: one pool per
//!   host, TLS through rustls with the Mozilla roots. No ALPN for h2, as the TS side never speaks it.
//! - **Never follows redirects and never decodes bodies.** No `accept-encoding` is sent unless the
//!   caller sets one, so bodies arrive as they are and pass on without being touched.
//! - **The bench override.** With `SOUSVIDE_BENCH=1`, `SOUSVIDE_UPSTREAM_OVERRIDE` sends matching
//!   hosts to a local base URL ([`UpstreamOverride`]); the caller keeps the original URL.
//!
//! Bodies stream: [`UpstreamClient::send`] returns as soon as the response head arrives, and the
//! [`Incoming`] body yields the upstream's frames as `Bytes` without copying. Dropping it before the
//! end closes that connection instead of returning it to the pool, which is how a client that goes
//! away aborts the upstream request. Deadlines are the caller's (`tokio::time::timeout`), because the
//! TS routes bound the whole exchange, body included.

use std::error::Error as _;
use std::fmt;
use std::future::Future;
use std::io;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use bytes::Bytes;
use http::{HeaderMap, Method, Request, Response, Uri};
use http_body_util::Full;
use hyper::body::Incoming;
use hyper_rustls::HttpsConnector;
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::connect::dns::Name;
use hyper_util::rt::{TokioExecutor, TokioTimer};
use url::Url;

use super::override_rules::UpstreamOverride;

/// Why an upstream exchange failed, in the classes `proxy-logging.ts` reports.
#[derive(Debug)]
pub enum UpstreamError {
	/// The deadline passed (`TimeoutError`).
	Timeout,
	/// The connection was reset or broken (`ECONNRESET`, `EPIPE`).
	Reset(String),
	/// No connection could be made (a refused connection, DNS): the request never went out.
	Connect(String),
	/// Anything else: TLS, a malformed response.
	Other(String),
}

impl UpstreamError {
	/// `upstreamError`'s `{ name, code }` for the `[proxy]` log line.
	#[must_use]
	pub fn name_and_code(&self) -> (&'static str, &'static str) {
		match self {
			Self::Timeout => ("TimeoutError", "timeout"),
			Self::Reset(_) => ("Error", "reset"),
			Self::Connect(_) | Self::Other(_) => ("Error", "upstream"),
		}
	}

	fn classify(error: &hyper_util::client::legacy::Error) -> Self {
		if error.is_connect() {
			return Self::Connect(error.to_string());
		}

		let mut source = error.source();

		while let Some(cause) = source {
			if let Some(io) = cause.downcast_ref::<io::Error>()
				&& matches!(
					io.kind(),
					io::ErrorKind::ConnectionReset | io::ErrorKind::BrokenPipe
				) {
				return Self::Reset(error.to_string());
			}

			source = cause.source();
		}

		Self::Other(error.to_string())
	}
}

impl fmt::Display for UpstreamError {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		match self {
			Self::Timeout => f.write_str("timed out"),
			Self::Reset(message) | Self::Connect(message) | Self::Other(message) => {
				f.write_str(message)
			}
		}
	}
}

impl std::error::Error for UpstreamError {}

/// Resolves hostnames to their IPv4 addresses only (`family: 4`).
#[derive(Debug, Clone, Copy, Default)]
pub struct Ipv4Resolver;

type Resolving = Pin<Box<dyn Future<Output = io::Result<std::vec::IntoIter<SocketAddr>>> + Send>>;

impl tower::Service<Name> for Ipv4Resolver {
	type Response = std::vec::IntoIter<SocketAddr>;
	type Error = io::Error;
	type Future = Resolving;

	fn poll_ready(&mut self, _: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
		Poll::Ready(Ok(()))
	}

	fn call(&mut self, name: Name) -> Self::Future {
		Box::pin(async move {
			let addresses: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), 0))
				.await?
				.filter(SocketAddr::is_ipv4)
				.collect();

			if addresses.is_empty() {
				return Err(io::Error::new(
					io::ErrorKind::NotFound,
					format!("{name} has no IPv4 address"),
				));
			}

			Ok(addresses.into_iter())
		})
	}
}

/// The pooled upstream client. Cheap to clone; clones share the pool.
#[derive(Clone)]
pub struct UpstreamClient {
	client: Client<HttpsConnector<HttpConnector<Ipv4Resolver>>, Full<Bytes>>,
	rules: Option<Arc<UpstreamOverride>>,
}

impl fmt::Debug for UpstreamClient {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		f.debug_struct("UpstreamClient")
			.field("override", &self.rules.is_some())
			.finish_non_exhaustive()
	}
}

impl UpstreamClient {
	/// A client that applies `rules` (the bench override) to every request, if given. Fails only when
	/// the TLS provider can't be set up.
	pub fn new(rules: Option<UpstreamOverride>) -> Result<Self, String> {
		let mut http = HttpConnector::new_with_resolver(Ipv4Resolver);
		http.enforce_http(false);
		http.set_nodelay(true);
		// `node:https` has no connect timeout of its own; the callers' deadlines bound the attempt
		http.set_connect_timeout(Some(Duration::from_secs(30)));

		let roots = rustls::RootCertStore {
			roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
		};
		let tls = rustls::ClientConfig::builder_with_provider(Arc::new(
			rustls::crypto::aws_lc_rs::default_provider(),
		))
		.with_safe_default_protocol_versions()
		.map_err(|error| error.to_string())?
		.with_root_certificates(roots)
		.with_no_client_auth();

		let connector = hyper_rustls::HttpsConnectorBuilder::new()
			.with_tls_config(tls)
			.https_or_http()
			.enable_http1()
			.wrap_connector(http);

		let client = Client::builder(TokioExecutor::new())
			.pool_timer(TokioTimer::new())
			.pool_idle_timeout(Duration::from_secs(60))
			.build(connector);

		Ok(Self {
			client,
			rules: rules.map(Arc::new),
		})
	}

	/// Where a request for `url` actually goes: the override's target, or `url` itself.
	#[must_use]
	pub fn target(&self, url: &Url) -> Url {
		self.rules
			.as_ref()
			.map_or_else(|| url.clone(), |rules| rules.target(url))
	}

	/// Sends one request to `url` (after the override) and returns at the response head. The body
	/// streams from the returned [`Incoming`].
	pub async fn send(
		&self,
		method: Method,
		url: &Url,
		headers: HeaderMap,
		body: Bytes,
	) -> Result<Response<Incoming>, UpstreamError> {
		let target = self.target(url);
		let uri: Uri = target
			.as_str()
			.parse()
			.map_err(|error: http::uri::InvalidUri| UpstreamError::Other(error.to_string()))?;

		let mut request = Request::new(Full::new(body));
		*request.method_mut() = method;
		*request.uri_mut() = uri;
		*request.headers_mut() = headers;

		self.client
			.request(request)
			.await
			.map_err(|error| UpstreamError::classify(&error))
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn applies_the_override_to_the_target_only() {
		let rules = UpstreamOverride::parse("*.googlevideo.com=http://127.0.0.1:9/gv").ok();
		let client = UpstreamClient::new(rules).unwrap_or_else(|e| panic!("{e}"));
		let url = Url::parse("https://rr1.googlevideo.com/videoplayback?id=1")
			.unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(
			client.target(&url).as_str(),
			"http://127.0.0.1:9/gv/videoplayback?id=1"
		);
		let plain = UpstreamClient::new(None).unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(plain.target(&url), url);
	}

	#[tokio::test]
	async fn resolves_ipv4_addresses_only() {
		let mut resolver = Ipv4Resolver;
		let name: Name = "localhost".parse().unwrap_or_else(|e| panic!("{e:?}"));
		let addresses: Vec<SocketAddr> = tower::Service::call(&mut resolver, name)
			.await
			.unwrap_or_else(|e| panic!("{e}"))
			.collect();

		assert_ne!(addresses, Vec::<SocketAddr>::new());
		assert!(addresses.iter().all(SocketAddr::is_ipv4));
	}
}
