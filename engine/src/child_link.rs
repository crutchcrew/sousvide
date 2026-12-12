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
		let connection = tokio::spawn(connection);

		let request = Request::get("/healthz")
			.header(header::HOST, format!("127.0.0.1:{port}"))
			.header(header::CONNECTION, HeaderValue::from_static("close"))
			.header(ENGINE_HEADER, secret)
			.header(PROBE_HEADER, "1")
			.body(Body::empty())
			.map_err(|e| e.to_string())?;

		let status = sender
			.send_request(request)
			.await
			.map(|response| response.status())
			.map_err(|e| e.to_string());
		connection.abort();
		status
	};

	tokio::time::timeout(deadline, exchange)
		.await
		.map_err(|_| format!("no answer in {} ms", deadline.as_millis()))?
}
