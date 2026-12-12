//! The watchdog's liveness check of the Bun child.
//!
//! Each check opens a connection of its own instead of borrowing one from the proxy's pool, so it never
//! waits behind proxied requests for a pooled connection and never lands on a keep-alive connection the
//! child is closing.

use std::time::Duration;

use axum::body::Body;
use http::header::{self, HeaderValue};
use http::{Request, StatusCode};
use hyper_util::rt::TokioIo;
use tokio::net::TcpStream;

use crate::proxy::{ENGINE_HEADER, PROBE_HEADER};

/// Aborts a spawned task when dropped: the probe's connection task must not outlive the probe, which
/// a timeout drops mid-exchange.
struct AbortOnDrop<T>(tokio::task::JoinHandle<T>);

impl<T> Drop for AbortOnDrop<T> {
	fn drop(&mut self) {
		self.0.abort();
	}
}

/// One check: `GET /healthz` on a new connection to `127.0.0.1:<port>`, marked as the engine's probe
/// (left out of the child's request metrics). Any answer within `deadline` counts, a 503 for a
/// database that is down included: the child is responsive, and the health routes report the rest.
/// `Err` says what went wrong.
pub async fn probe(port: u16, secret: &str, deadline: Duration) -> Result<StatusCode, String> {
	let exchange = async {
		let stream = TcpStream::connect(("127.0.0.1", port))
			.await
			.map_err(|e| format!("connect: {e}"))?;
		let _ = stream.set_nodelay(true);
		let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(stream))
			.await
			.map_err(|e| e.to_string())?;
		let _connection = AbortOnDrop(tokio::spawn(connection));

		let request = Request::get("/healthz")
			.header(header::HOST, format!("127.0.0.1:{port}"))
			.header(header::CONNECTION, HeaderValue::from_static("close"))
			.header(ENGINE_HEADER, secret)
			.header(PROBE_HEADER, "1")
			.body(Body::empty())
			.map_err(|e| e.to_string())?;

		sender
			.send_request(request)
			.await
			.map(|response| response.status())
			.map_err(|e| e.to_string())
	};

	tokio::time::timeout(deadline, exchange)
		.await
		.map_err(|_| format!("no answer in {} ms", deadline.as_millis()))?
}

#[cfg(test)]
mod tests {
	use tokio::io::AsyncReadExt as _;
	use tokio::net::TcpListener;

	use super::*;

	#[tokio::test]
	async fn a_probe_that_times_out_closes_its_connection() {
		let listener = TcpListener::bind("127.0.0.1:0")
			.await
			.unwrap_or_else(|e| panic!("{e}"));
		let port = listener
			.local_addr()
			.unwrap_or_else(|e| panic!("{e}"))
			.port();

		// A child that reads the request and never answers
		let server = tokio::spawn(async move {
			let (mut stream, _) = listener.accept().await.unwrap_or_else(|e| panic!("{e}"));
			let mut buffer = [0_u8; 4096];
			let mut total = 0;

			loop {
				match stream.read(&mut buffer).await {
					Ok(0) | Err(_) => return total,
					Ok(read) => total += read,
				}
			}
		});

		let result = probe(port, "secret", Duration::from_millis(100)).await;
		assert!(result.is_err_and(|error| error.starts_with("no answer")));

		// The probe gave up: the server must see the connection close, not wait forever
		let read = tokio::time::timeout(Duration::from_secs(2), server)
			.await
			.unwrap_or_else(|_| panic!("the probe's connection outlived its timeout"))
			.unwrap_or_else(|e| panic!("{e}"));
		assert!(read > 0, "the request never arrived");
	}
}
