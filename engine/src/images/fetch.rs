//! Fetching images from Google, behind [`ImageUpstream`] so the routes don't depend on the client.
//!
//! [`HttpUpstream`] is a private client until the shared upstream client lands
//! (`engine/src/upstream/client.rs`, M1.a); swapping it is one `impl ImageUpstream` for that client.
//! It behaves as the app's fetches do for these routes:
//!
//! - nothing from the client's request is sent (no cookies, user agent, address or referer);
//! - redirects are not followed here: the thumbnail proxy treats one as an error (`redirect:
//!   'error'`), and `/_image` follows them itself, checking each hop against `remotePatterns`;
//! - the whole exchange, body included, has a 10-second deadline (`AbortSignal.timeout(10_000)`);
//! - connections are kept alive and pinned to IPv4, as `server/upstream-fetch.ts` pins the player's
//!   requests;
//! - in bench mode `SOUSVIDE_UPSTREAM_OVERRIDE` sends the request to the mock instead
//!   ([`UpstreamOverride`]); the URL the routes see, and check, stays the original.

use std::future::Future;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use bytes::{Bytes, BytesMut};
use http::{HeaderMap, StatusCode};
use http_body_util::BodyExt as _;
use url::Url;

use crate::upstream::override_rules::UpstreamOverride;

/// `UPSTREAM_TIMEOUT_MS` and the thumbnail proxy's timeout.
pub const UPSTREAM_TIMEOUT: Duration = Duration::from_secs(10);

/// A boxed future, so the trait stays object-safe.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// An upstream answer: status, headers, and the body as it streams in.
#[derive(Debug)]
pub struct UpstreamResponse {
	pub status: StatusCode,
	pub headers: HeaderMap,
	pub body: Body,
}

/// Why an upstream request failed before it produced a response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchError(pub String);

impl std::fmt::Display for FetchError {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.write_str(&self.0)
	}
}

impl std::error::Error for FetchError {}

/// Who fetches upstream images for the routes.
pub trait ImageUpstream: Send + Sync + 'static {
	/// `GET url` without following redirects, with the deadline above.
	fn get(&self, url: &Url) -> BoxFuture<'_, Result<UpstreamResponse, FetchError>>;
}

/// Resolves names to their IPv4 addresses only (`family: 4`).
#[derive(Debug, Clone, Copy)]
struct Ipv4Only;

impl reqwest::dns::Resolve for Ipv4Only {
	fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
		Box::pin(async move {
			let addresses: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), 0))
				.await?
				.filter(SocketAddr::is_ipv4)
				.collect();

			if addresses.is_empty() {
				return Err(format!("{} has no IPv4 address", name.as_str()).into());
			}

			let addresses: reqwest::dns::Addrs = Box::new(addresses.into_iter());
			Ok(addresses)
		})
	}
}

/// The engine's own client for image fetches.
#[derive(Debug, Clone)]
pub struct HttpUpstream {
	client: reqwest::Client,
	override_rules: Option<Arc<UpstreamOverride>>,
}

impl HttpUpstream {
	/// # Errors
	///
	/// When the TLS backend can't be set up.
	pub fn new(override_rules: Option<UpstreamOverride>) -> Result<Self, String> {
		let client = reqwest::Client::builder()
			.redirect(reqwest::redirect::Policy::none())
			.timeout(UPSTREAM_TIMEOUT)
			.pool_idle_timeout(Duration::from_secs(60))
			.tcp_nodelay(true)
			.dns_resolver(Arc::new(Ipv4Only))
			.build()
			.map_err(|error| format!("[image] cannot build the upstream client: {error}"))?;

		Ok(Self {
			client,
			override_rules: override_rules.map(Arc::new),
		})
	}
}

impl ImageUpstream for HttpUpstream {
	fn get(&self, url: &Url) -> BoxFuture<'_, Result<UpstreamResponse, FetchError>> {
		let target = self
			.override_rules
			.as_ref()
			.map_or_else(|| url.clone(), |rules| rules.target(url));

		Box::pin(async move {
			let response = self
				.client
				.get(target)
				.send()
				.await
				.map_err(|error| FetchError(error.to_string()))?;
			let response: http::Response<reqwest::Body> = response.into();
			let (parts, body) = response.into_parts();

			Ok(UpstreamResponse {
				status: parts.status,
				headers: parts.headers,
				body: Body::new(body),
			})
		})
	}
}

/// Reads a whole body, refusing one longer than `limit` bytes.
///
/// # Errors
///
/// A body that fails mid-stream or grows past the limit.
pub async fn read_body(body: Body, limit: usize) -> Result<Bytes, FetchError> {
	let mut body = body;
	let mut collected = BytesMut::new();

	while let Some(frame) = body.frame().await {
		let frame = frame.map_err(|error| FetchError(error.to_string()))?;

		if let Ok(data) = frame.into_data() {
			if collected.len() + data.len() > limit {
				return Err(FetchError(format!("the body is over {limit} bytes")));
			}

			collected.extend_from_slice(&data);
		}
	}

	Ok(collected.freeze())
}
