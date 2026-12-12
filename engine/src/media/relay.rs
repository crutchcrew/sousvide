//! `relay` and `fetchRedirects` from `features/player/server/proxy.ts`: send a validated request
//! upstream, follow at most three redirects that stay inside the allow-list, and stream the answer
//! back with only the headers the player needs.
//!
//! The body is passed on frame by frame as the upstream delivers it (`Bytes`, no copy), and only as
//! fast as the client takes it: hyper polls [`MeteredBody`] when the client's socket has room. Each
//! frame is counted as it goes out (`proxy_bytes_total` and the subject's daily bytes), the stream
//! slot is held until the body ends, and a client that goes away drops the body, which drops the
//! upstream connection with it.

use std::error::Error as StdError;
use std::fmt::Write as _;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

use axum::body::Body;
use bytes::Bytes;
use http::header::{self, HeaderMap, HeaderName, HeaderValue};
use http::{Method, Response, StatusCode};
use http_body::{Frame, SizeHint};
use hyper::body::Incoming;
use tokio::time::Sleep;
use url::Url;

use super::Shared;
use super::sabr::{SabrScanner, request_number};
use super::targets::{allowed_relay_target, is_media, match_target};
use crate::limits::proxy_quota::StreamSlot;
use crate::upstream::client::UpstreamError;

/// Redirects followed before the relay gives up (`MAX_REDIRECTS`).
const MAX_REDIRECTS: usize = 3;

/// Each upstream request, body included, must finish within this (`TIMEOUT_MS`).
pub const TIMEOUT: Duration = Duration::from_secs(60);

/// Upstream response headers passed on to the client (`FORWARDED_RESPONSE_HEADERS`).
const FORWARDED_RESPONSE_HEADERS: [&str; 4] = [
	"content-type",
	"content-range",
	"accept-ranges",
	"x-head-seqnum",
];

/// Headers Node keeps only the first of when an upstream repeats them.
const SINGLE_VALUED: [&str; 2] = ["content-type", "content-length"];

/// The sandbox every relayed response gets: nothing Google returns may ever run on our origin.
pub const RELAY_CSP: &str = "default-src 'none'; sandbox";

/// Bytes a stream counts against its subject's daily budget at once. The budget is checked when a
/// request starts, so a stream reports in batches without changing any decision.
const QUOTA_BATCH: u64 = 256 * 1024;

type BoxError = Box<dyn StdError + Send + Sync>;

/// One relay: what to send, where, and what it holds.
pub struct Relay {
	pub method: Method,
	pub target: Url,
	pub headers: HeaderMap,
	/// The request body (`POST` only), buffered so a redirect can send it again.
	pub body: Bytes,
	/// The subject's stream slot, for media requests. The response body holds it until it ends.
	pub slot: Option<StreamSlot>,
	pub subject: String,
	/// Live, `AirPlay` and Invidious segments: redirects may only reach googlevideo media.
	pub media_only: bool,
	/// A content type that replaces the upstream's.
	pub content_type: Option<&'static str>,
}

/// `logUpstream`: one `[proxy]` line for an upstream answer of 400 or more, or a failure, with only
/// the first path segment (two under `/api/`) and the request number. Never the URL.
pub fn log_upstream(target: &Url, status: u16, started: Instant, error: Option<(&str, &str)>) {
	if error.is_none() && status < 400 {
		return;
	}

	let mut segments = target
		.path()
		.split('/')
		.filter(|segment| !segment.is_empty());
	let first = segments.next();
	let second = segments.next();
	let path = match (first, second) {
		(Some("api"), Some(second)) => format!("api/{second}"),
		(Some(first), _) => first.to_owned(),
		(None, _) => "root".to_owned(),
	};
	let rn = request_number(target).map_or_else(|| "null".to_owned(), |rn| rn.to_string());
	let mut line = format!(
		r#"{{"status":{status},"path":{},"rn":{rn},"ms":{}"#,
		serde_json::Value::String(path),
		super::rounded_ms(started.elapsed())
	);

	if let Some((name, code)) = error {
		let _ = write!(line, r#","name":"{name}","code":"{code}""#);
	}

	line.push('}');
	super::stdout_line(&format!("[proxy] {line}"));
}

/// Logs an abort if the client goes away while the upstream request is in flight, as the TS relay
/// does when `request.signal` aborts `upstreamFetch`.
struct AbortLog<'a> {
	target: &'a Url,
	started: Instant,
	armed: bool,
}

impl Drop for AbortLog<'_> {
	fn drop(&mut self) {
		if self.armed {
			log_upstream(
				self.target,
				502,
				self.started,
				Some(("AbortError", "abort")),
			);
		}
	}
}

/// What the redirect loop ends with.
enum Fetched {
	Upstream {
		response: Response<Incoming>,
		target: Url,
		deadline: tokio::time::Instant,
	},
	/// A refusal of the relay's own, passed on as if upstream had sent it.
	Refused { body: &'static str, target: Url },
}

fn first_value(headers: &HeaderMap, name: &str) -> Option<HeaderValue> {
	headers.get(name).cloned()
}

fn joined_value(headers: &HeaderMap, name: &str) -> Option<HeaderValue> {
	let mut values = headers.get_all(name).iter();
	let first = values.next()?;
	let mut joined = first.as_bytes().to_vec();

	for value in values {
		joined.extend_from_slice(b", ");
		joined.extend_from_slice(value.as_bytes());
	}

	HeaderValue::from_bytes(&joined).ok()
}

impl Shared {
	/// `fetchRedirects`.
	async fn fetch_redirects(
		&self,
		relay: &Relay,
		started: Instant,
	) -> Result<Fetched, UpstreamError> {
		let mut next = relay.target.clone();

		for _ in 0..=MAX_REDIRECTS {
			let rule = match_target(&next);

			if !allowed_relay_target(&next, relay.media_only)
				|| (relay.method == Method::POST && !rule.is_some_and(super::targets::Rule::post))
			{
				return Ok(Fetched::Refused {
					body: "target not allowed",
					target: next,
				});
			}

			let deadline = tokio::time::Instant::now() + TIMEOUT;
			let response = tokio::time::timeout_at(
				deadline,
				self.client.send(
					relay.method.clone(),
					&next,
					relay.headers.clone(),
					relay.body.clone(),
				),
			)
			.await
			.map_err(|_| UpstreamError::Timeout)??;

			let status = response.status().as_u16();

			if !response.status().is_success() {
				log_upstream(&next, status, started, None);
			}

			let location = response
				.headers()
				.get(header::LOCATION)
				.map(|value| String::from_utf8_lossy(value.as_bytes()).into_owned());

			let Some(location) = location.filter(|_| (300..400).contains(&status)) else {
				return Ok(Fetched::Upstream {
					response,
					target: next,
					deadline,
				});
			};

			// The body of a redirect is never read; dropping it closes that connection
			drop(response);
			next = next
				.join(&location)
				.map_err(|error| UpstreamError::Other(error.to_string()))?;
		}

		Ok(Fetched::Refused {
			body: "too many redirects",
			target: next,
		})
	}

	/// `relay`: streams the validated upstream response. The body owns the slot once it is handed
	/// off; every other exit drops it here.
	pub(super) async fn relay(self: &Arc<Self>, mut relay: Relay) -> Response<Body> {
		let started = Instant::now();
		let mut abort = AbortLog {
			target: &relay.target,
			started,
			armed: true,
		};
		let fetched = self.fetch_redirects(&relay, started).await;
		abort.armed = false;
		drop(abort);

		let fetched = match fetched {
			Ok(fetched) => fetched,
			Err(error) => {
				log_upstream(&relay.target, 502, started, Some(error.name_and_code()));
				eprintln_upstream(&error);
				return empty(StatusCode::BAD_GATEWAY);
			}
		};

		let mut headers = HeaderMap::new();
		headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
		headers.insert(
			header::X_CONTENT_TYPE_OPTIONS,
			HeaderValue::from_static("nosniff"),
		);
		headers.insert(
			header::CONTENT_SECURITY_POLICY,
			HeaderValue::from_static(RELAY_CSP),
		);

		let (status, source, final_target, deadline) = match fetched {
			Fetched::Upstream {
				response,
				target,
				deadline,
			} => {
				let (parts, incoming) = response.into_parts();
				copy_upstream_headers(&parts.headers, &mut headers);

				let has_body = relay.method != Method::HEAD
					&& !matches!(parts.status.as_u16(), 101 | 204 | 205 | 304);
				let source = has_body.then_some(Source::Upstream(incoming));

				(parts.status, source, target, Some(deadline))
			}
			Fetched::Refused { body, target } => {
				headers.insert(
					header::CONTENT_TYPE,
					HeaderValue::from_static("text/plain;charset=utf-8"),
				);

				(
					StatusCode::BAD_GATEWAY,
					Some(Source::Fixed(Some(Bytes::from_static(body.as_bytes())))),
					target,
					None,
				)
			}
		};

		if let Some(content_type) = relay.content_type {
			headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
		}

		let mut scanner = SabrScanner::observe(
			&relay.method,
			&relay.target,
			&relay.body,
			status.as_u16(),
			started,
		);

		let body = if let Some(source) = source {
			Body::new(MeteredBody::new(
				Arc::clone(self),
				source,
				deadline,
				is_media(&final_target),
				relay.slot.take(),
				std::mem::take(&mut relay.subject),
				scanner,
			))
		} else {
			if let Some(scanner) = &mut scanner {
				self.report(scanner.finish());
			}

			Body::empty()
		};

		let mut response = Response::new(body);
		*response.status_mut() = status;
		*response.headers_mut() = headers;
		response
	}
}

/// The upstream response headers the relay passes on, and its length when the body is unencoded.
fn copy_upstream_headers(upstream: &HeaderMap, headers: &mut HeaderMap) {
	for name in FORWARDED_RESPONSE_HEADERS {
		let value = if SINGLE_VALUED.contains(&name) {
			first_value(upstream, name)
		} else {
			joined_value(upstream, name)
		};

		if let Some(value) = value {
			headers.insert(HeaderName::from_static(name), value);
		}
	}

	// No accept-encoding is sent upstream, so the body arrives (and is passed on) unencoded
	if let Some(length) = first_value(upstream, "content-length")
		&& !upstream.contains_key(header::CONTENT_ENCODING)
	{
		headers.insert(header::CONTENT_LENGTH, length);
	}
}

fn eprintln_upstream(error: &UpstreamError) {
	if matches!(error, UpstreamError::Connect(_) | UpstreamError::Other(_)) {
		eprintln!("[engine] media upstream: {error}");
	}
}

/// An empty response with `status` (`new Response(null, { status })`).
#[must_use]
pub fn empty(status: StatusCode) -> Response<Body> {
	let mut response = Response::new(Body::empty());
	*response.status_mut() = status;
	response
}

enum Source {
	Upstream(Incoming),
	Fixed(Option<Bytes>),
}

/// `meteredBody`: the relayed body, counted as it is sent, holding the stream slot until it ends.
pub struct MeteredBody {
	shared: Arc<Shared>,
	source: Source,
	deadline: Option<Pin<Box<Sleep>>>,
	/// Whether this body counts in the `proxy_streams` gauge (media).
	playback: bool,
	slot: Option<StreamSlot>,
	subject: String,
	scanner: Option<SabrScanner>,
	/// Bytes sent but not yet added to the subject's daily total.
	pending: u64,
	finished: bool,
}

impl MeteredBody {
	fn new(
		shared: Arc<Shared>,
		source: Source,
		deadline: Option<tokio::time::Instant>,
		playback: bool,
		slot: Option<StreamSlot>,
		subject: String,
		scanner: Option<SabrScanner>,
	) -> Self {
		if playback {
			shared.stats.streams.fetch_add(1, Ordering::Relaxed);
		}

		Self {
			shared,
			source,
			deadline: deadline.map(|at| Box::pin(tokio::time::sleep_until(at))),
			playback,
			slot,
			subject,
			scanner,
			pending: 0,
			finished: false,
		}
	}

	fn flush(&mut self) {
		if self.pending == 0 {
			return;
		}

		let bytes = std::mem::take(&mut self.pending);
		let quota = &self.shared.quota;

		if let Some(warning) =
			quota
				.bytes
				.count(&self.subject, bytes, quota.daily_limit, crate::unix_ms())
		{
			eprintln!("{warning}");
		}
	}

	fn count(&mut self, bytes: usize) {
		let bytes = bytes as u64;
		self.shared.stats.bytes.fetch_add(bytes, Ordering::Relaxed);
		self.pending += bytes;

		if self.pending >= QUOTA_BATCH {
			self.flush();
		}
	}

	fn finish(&mut self) {
		if self.finished {
			return;
		}

		self.finished = true;
		self.flush();

		if let Some(scanner) = &mut self.scanner {
			let findings = scanner.finish();
			self.shared.report(findings);
		}

		if self.playback {
			self.shared.stats.streams.fetch_sub(1, Ordering::Relaxed);
		}

		self.slot = None;
	}
}

impl Drop for MeteredBody {
	fn drop(&mut self) {
		self.finish();
	}
}

impl http_body::Body for MeteredBody {
	type Data = Bytes;
	type Error = BoxError;

	fn poll_frame(
		self: Pin<&mut Self>,
		cx: &mut Context<'_>,
	) -> Poll<Option<Result<Frame<Bytes>, BoxError>>> {
		let this = self.get_mut();

		if this.finished {
			return Poll::Ready(None);
		}

		if let Some(deadline) = &mut this.deadline
			&& deadline.as_mut().poll(cx).is_ready()
		{
			this.finish();
			return Poll::Ready(Some(Err("the upstream response timed out".into())));
		}

		loop {
			let polled = match &mut this.source {
				Source::Fixed(bytes) => {
					Poll::Ready(bytes.take().map(|bytes| Ok(Frame::data(bytes))))
				}
				Source::Upstream(incoming) => match Pin::new(incoming).poll_frame(cx) {
					Poll::Ready(Some(Err(error))) => Poll::Ready(Some(Err(BoxError::from(error)))),
					Poll::Ready(Some(Ok(frame))) => Poll::Ready(Some(Ok(frame))),
					Poll::Ready(None) => Poll::Ready(None),
					Poll::Pending => Poll::Pending,
				},
			};

			return match polled {
				Poll::Pending => Poll::Pending,
				Poll::Ready(None) => {
					this.finish();
					Poll::Ready(None)
				}
				Poll::Ready(Some(Err(error))) => {
					this.finish();
					Poll::Ready(Some(Err(error)))
				}
				Poll::Ready(Some(Ok(frame))) => {
					let Some(data) = frame.data_ref() else {
						// A web stream carries no trailers; the TS relay drops them too
						continue;
					};

					this.count(data.len());

					if let Some(scanner) = &mut this.scanner {
						scanner.push(data);
					}

					Poll::Ready(Some(Ok(frame)))
				}
			};
		}
	}

	fn is_end_stream(&self) -> bool {
		match &self.source {
			Source::Fixed(bytes) => bytes.is_none(),
			Source::Upstream(incoming) => http_body::Body::is_end_stream(incoming),
		}
	}

	fn size_hint(&self) -> SizeHint {
		match &self.source {
			Source::Fixed(_) => SizeHint::default(),
			Source::Upstream(incoming) => http_body::Body::size_hint(incoming),
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn joins_repeated_headers_like_fetch() {
		let mut headers = HeaderMap::new();
		headers.append("accept-ranges", HeaderValue::from_static("bytes"));
		headers.append("accept-ranges", HeaderValue::from_static("none"));

		assert_eq!(
			joined_value(&headers, "accept-ranges"),
			Some(HeaderValue::from_static("bytes, none"))
		);
		assert_eq!(joined_value(&headers, "content-range"), None);
	}
}
