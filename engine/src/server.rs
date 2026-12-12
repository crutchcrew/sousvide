//! Listeners: accepts connections (plain or TLS), serves them with HTTP/1.1 or HTTP/2, and on
//! shutdown stops accepting and drains the connections it has, within a bound.

use std::convert::Infallible;
use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use http::Request;
use http::header::{self, HeaderValue};
use hyper::body::Incoming;
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use hyper_util::server::conn::auto;
use hyper_util::server::graceful::{GracefulShutdown, Watcher};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpListener;
use tokio::sync::watch;
use tokio_rustls::TlsAcceptor;
use tower::ServiceExt as _;

use crate::forwarding::peer_text;
use crate::metrics::{IN_FLIGHT, Metrics};
use crate::routes::Peer;

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);

/// What every response of a listener gets on its way out.
#[derive(Clone)]
pub struct Finish {
	/// `Strict-Transport-Security`, which the engine owns (the child never sends it behind the engine).
	pub hsts: Option<HeaderValue>,
	pub metrics: Option<Arc<Metrics>>,
	pub in_flight: Arc<AtomicI64>,
}

impl Finish {
	#[must_use]
	pub fn new(hsts: Option<HeaderValue>, metrics: Option<Arc<Metrics>>) -> Self {
		Self {
			hsts,
			metrics,
			in_flight: Arc::new(AtomicI64::new(0)),
		}
	}

	fn track(&self, delta: i64) {
		let now = self.in_flight.fetch_add(delta, Ordering::Relaxed) + delta;

		if let Some(metrics) = &self.metrics {
			#[expect(
				clippy::cast_precision_loss,
				reason = "a request count stays far below 2^52"
			)]
			metrics.set(IN_FLIGHT, &[], now as f64);
		}
	}
}

/// Accepts until `shutdown` turns true, then drains open connections for at most `drain`.
pub async fn serve(
	listener: TcpListener,
	tls: Option<TlsAcceptor>,
	router: Router,
	finish: Finish,
	mut shutdown: watch::Receiver<bool>,
	drain: Duration,
) {
	let graceful = GracefulShutdown::new();

	loop {
		let accepted = tokio::select! {
			accepted = listener.accept() => accepted,
			_ = shutdown.wait_for(|stop| *stop) => break,
		};

		let (stream, address) = match accepted {
			Ok(connection) => connection,
			Err(error) => {
				// Out of file descriptors and the like: back off instead of spinning
				eprintln!("[engine] accept failed: {error}");
				tokio::time::sleep(Duration::from_millis(50)).await;
				continue;
			}
		};

		let _ = stream.set_nodelay(true);
		let peer = peer_text(address.ip());
		let watcher = graceful.watcher();
		let router = router.clone();
		let finish = finish.clone();
		let tls = tls.clone();

		tokio::spawn(async move {
			match tls {
				Some(acceptor) => {
					if let Ok(Ok(stream)) =
						tokio::time::timeout(HANDSHAKE_TIMEOUT, acceptor.accept(stream)).await
					{
						connection(stream, peer, router, finish, watcher).await;
					}
				}
				None => connection(stream, peer, router, finish, watcher).await,
			}
		});
	}

	drop(listener);

	if tokio::time::timeout(drain, graceful.shutdown())
		.await
		.is_err()
	{
		eprintln!(
			"[engine] connections still open after {} s; closing them",
			drain.as_secs()
		);
	}
}

/// Counts one request in flight for as long as it lives.
struct InFlight(Finish);

impl InFlight {
	fn start(finish: Finish) -> Self {
		finish.track(1);
		Self(finish)
	}
}

impl Drop for InFlight {
	fn drop(&mut self) {
		self.0.track(-1);
	}
}

async fn connection<S>(stream: S, peer: String, router: Router, finish: Finish, watcher: Watcher)
where
	S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
	let service = hyper::service::service_fn(move |mut request: Request<Incoming>| {
		request.extensions_mut().insert(Peer(peer.clone()));
		let router = router.clone();
		let finish = finish.clone();

		async move {
			// A guard, so a request whose future hyper drops (client gone, stream reset) still leaves
			let _in_flight = InFlight::start(finish.clone());
			let result = router.oneshot(request.map(Body::new)).await;

			let mut response = match result {
				Ok(response) => response,
				Err(never) => match never {},
			};

			if let Some(hsts) = &finish.hsts {
				response
					.headers_mut()
					.insert(header::STRICT_TRANSPORT_SECURITY, hsts.clone());
			}

			Ok::<_, Infallible>(response)
		}
	});

	let mut builder = auto::Builder::new(TokioExecutor::new());
	builder.http1().timer(TokioTimer::new());
	builder.http2().timer(TokioTimer::new());

	let served = builder
		.serve_connection(TokioIo::new(stream), service)
		.into_owned();

	// A client that drops its connection mid-request is ordinary; nothing to report
	let _ = watcher.watch(served).await;
}
