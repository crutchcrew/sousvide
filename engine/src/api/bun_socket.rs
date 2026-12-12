//! The engine's limit spends on Bun's limits socket (`packages/app/src/server/engine-socket.ts`).
//!
//! Every request that spends a Bun-owned bucket asks Bun to spend it ([`super::limits`]). Over
//! `POST /api/engine/limits` that is an HTTP request through Bun's `node:http` adapter and Astro's
//! whole middleware, about 90 µs of Bun's one thread each, which capped `account-refresh` below the
//! TS stack (M3 gate). The socket runs the same `checkLimits` without either:
//!
//! - **Where.** A Unix socket in a directory of the engine's own ([`SocketDir`], mode 0700, under the
//!   temp directory), named to Bun by `SOUSVIDE_ENGINE_SOCKET`. `start.ts` listens on it before
//!   Astro loads.
//! - **What.** Lines of text. A connection opens with the per-boot secret (Bun closes it on a wrong
//!   one); then each line is `{"checks":[[key, limit, group], …]}`, the body the HTTP route takes,
//!   and each answer one line: `ok`, the `Retry-After` seconds, or `bad`.
//! - **Connections.** One exchange at a time per connection, on the request's own task (no hand-off
//!   to a connection task as hyper's pool makes). Idle ones are kept ([`MAX_IDLE`]); one that Bun
//!   closed (a restart) fails the write, so nothing went out, and the exchange is tried once on a
//!   new one. Once the checks are written, a missing answer is
//!   [`Indeterminate`](SocketError::Indeterminate): Bun may have spent them, so they are never sent
//!   again. A cancelled exchange drops its connection, so no answer is ever read by the wrong
//!   request.
//! - **No socket** (the directory couldn't be made, Bun can't listen, a web command that isn't
//!   `start.ts`): [`Unreachable`](SocketError::Unreachable), and the caller spends over HTTP.

use std::fmt::Write as _;
use std::os::unix::fs::DirBuilderExt as _;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use tokio::io::{AsyncBufReadExt as _, AsyncReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::net::UnixStream;

/// Idle connections kept for the next spends; the peak concurrency opens more, which close after.
pub const MAX_IDLE: usize = 64;

/// The longest answer Bun gives (`bad`, or seconds) is a few bytes.
const MAX_ANSWER_BYTES: u64 = 32;

/// `sun_path` is 104 bytes on macOS, 108 on Linux.
const MAX_PATH_BYTES: usize = 100;

/// Why the socket gave no answer.
#[derive(Debug)]
pub enum SocketError {
	/// Nothing reached Bun: no connection could be opened, or the checks couldn't be written.
	Unreachable(String),
	/// The checks went out but no answer came back: Bun may have spent them.
	Indeterminate(String),
}

/// How an exchange failed.
enum Exchange {
	/// The checks couldn't be written: Bun never saw them.
	NotSent(String),
	/// Written, then no answer.
	Unanswered(String),
}

/// A pool of connections to Bun's limits socket.
pub struct LimitSocket {
	path: PathBuf,
	secret: String,
	idle: Mutex<Vec<BufReader<UnixStream>>>,
}

impl std::fmt::Debug for LimitSocket {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("LimitSocket")
			.field("path", &self.path)
			.finish_non_exhaustive()
	}
}

impl LimitSocket {
	#[must_use]
	pub fn new(path: PathBuf, secret: String) -> Self {
		Self {
			path,
			secret,
			idle: Mutex::new(Vec::new()),
		}
	}

	/// Sends one line of checks (no newline in it) and returns Bun's answer line.
	pub async fn ask(&self, line: &str) -> Result<String, SocketError> {
		if let Some(mut connection) = self.take() {
			match exchange(&mut connection, line).await {
				Ok(answer) => {
					self.keep(connection);
					return Ok(answer);
				}
				// Bun closed it (a restart): the checks never went out, so a new one may carry them
				Err(Exchange::NotSent(_)) => {}
				Err(Exchange::Unanswered(error)) => return Err(SocketError::Indeterminate(error)),
			}
		}

		let mut connection = self.connect().await.map_err(SocketError::Unreachable)?;

		match exchange(&mut connection, line).await {
			Ok(answer) => {
				self.keep(connection);
				Ok(answer)
			}
			Err(Exchange::NotSent(error)) => Err(SocketError::Unreachable(error)),
			Err(Exchange::Unanswered(error)) => Err(SocketError::Indeterminate(error)),
		}
	}

	fn take(&self) -> Option<BufReader<UnixStream>> {
		self.idle
			.lock()
			.unwrap_or_else(PoisonError::into_inner)
			.pop()
	}

	fn keep(&self, connection: BufReader<UnixStream>) {
		let mut idle = self.idle.lock().unwrap_or_else(PoisonError::into_inner);

		if idle.len() < MAX_IDLE {
			idle.push(connection);
		}
	}

	async fn connect(&self) -> Result<BufReader<UnixStream>, String> {
		let mut stream = UnixStream::connect(&self.path)
			.await
			.map_err(|error| error.to_string())?;
		let hello = format!("{}\n", self.secret);

		stream
			.write_all(hello.as_bytes())
			.await
			.map_err(|error| error.to_string())?;

		Ok(BufReader::new(stream))
	}
}

async fn exchange(connection: &mut BufReader<UnixStream>, line: &str) -> Result<String, Exchange> {
	let mut message = String::with_capacity(line.len() + 1);
	message.push_str(line);
	message.push('\n');

	connection
		.get_mut()
		.write_all(message.as_bytes())
		.await
		.map_err(|error| Exchange::NotSent(error.to_string()))?;

	let mut answer = String::new();
	(&mut *connection)
		.take(MAX_ANSWER_BYTES)
		.read_line(&mut answer)
		.await
		.map_err(|error| Exchange::Unanswered(error.to_string()))?;

	// Bun closed the connection (a wrong secret, a restart), or sent more than an answer
	if answer.pop() != Some('\n') {
		return Err(Exchange::Unanswered(String::from("no answer")));
	}

	Ok(answer)
}

/// The engine's private directory for the limits socket, removed when dropped.
#[derive(Debug)]
pub struct SocketDir {
	dir: PathBuf,
}

impl SocketDir {
	/// A new directory under `parent` (the temp directory), mode 0700, with a name nobody can have
	/// made first: creation fails if it exists.
	pub fn create(parent: &Path) -> Result<Self, String> {
		let mut bytes = [0_u8; 6];
		getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
		let suffix = bytes.iter().fold(String::new(), |mut text, byte| {
			let _ = write!(text, "{byte:02x}");
			text
		});
		let dir = parent.join(format!("sousvide-engine-{suffix}"));

		let socket_bytes = dir.join("limits.sock").as_os_str().len();

		if socket_bytes > MAX_PATH_BYTES {
			return Err(format!(
				"{} is too long for a socket path ({socket_bytes} bytes)",
				dir.display()
			));
		}

		std::fs::DirBuilder::new()
			.mode(0o700)
			.create(&dir)
			.map_err(|error| format!("{}: {error}", dir.display()))?;

		Ok(Self { dir })
	}

	/// The socket's path in the directory.
	#[must_use]
	pub fn socket(&self) -> PathBuf {
		self.dir.join("limits.sock")
	}
}

impl Drop for SocketDir {
	fn drop(&mut self) {
		let _ = std::fs::remove_dir_all(&self.dir);
	}
}

#[cfg(test)]
mod tests {
	use std::os::unix::fs::PermissionsExt as _;

	use tokio::net::UnixListener;

	use super::*;

	/// A Bun stand-in: checks the secret line, then answers each line with `answer`, and closes
	/// each connection after `per_connection` answers.
	fn fake_bun(path: &Path, answer: &'static str, per_connection: usize) {
		let listener = UnixListener::bind(path).unwrap_or_else(|e| panic!("{e}"));

		tokio::spawn(async move {
			loop {
				let Ok((stream, _)) = listener.accept().await else {
					return;
				};
				tokio::spawn(async move {
					let mut lines = BufReader::new(stream).lines();
					let Ok(Some(secret)) = lines.next_line().await else {
						return;
					};

					if secret != "s3cret" {
						return;
					}

					for _ in 0..per_connection {
						let Ok(Some(_)) = lines.next_line().await else {
							return;
						};
						let reply = format!("{answer}\n");
						if lines
							.get_mut()
							.get_mut()
							.write_all(reply.as_bytes())
							.await
							.is_err()
						{
							return;
						}
					}
				});
			}
		});
	}

	#[tokio::test]
	async fn asks_bun_and_reuses_the_connection() {
		let dir = SocketDir::create(&std::env::temp_dir()).unwrap_or_else(|e| panic!("{e}"));
		let mode = std::fs::metadata(&dir.dir)
			.map_or_else(|e| panic!("{e}"), |meta| meta.permissions().mode() & 0o777);
		assert_eq!(mode, 0o700);

		fake_bun(&dir.socket(), "ok", 1000);
		let socket = LimitSocket::new(dir.socket(), "s3cret".to_owned());

		for _ in 0..3 {
			assert_eq!(socket.ask("{}").await.ok().as_deref(), Some("ok"));
		}
		assert_eq!(socket.idle.lock().map(|idle| idle.len()).ok(), Some(1));
	}

	#[tokio::test]
	async fn a_connection_bun_closed_is_replaced() {
		let dir = SocketDir::create(&std::env::temp_dir()).unwrap_or_else(|e| panic!("{e}"));
		// Every connection answers once, as if Bun restarted after each spend
		fake_bun(&dir.socket(), "7", 1);
		let socket = LimitSocket::new(dir.socket(), "s3cret".to_owned());

		for _ in 0..3 {
			assert_eq!(socket.ask("{}").await.ok().as_deref(), Some("7"));
			// The close lands before the next spend, as a restart's does
			tokio::time::sleep(std::time::Duration::from_millis(50)).await;
		}
	}

	#[tokio::test]
	async fn checks_written_without_an_answer_are_never_sent_again() {
		let dir = SocketDir::create(&std::env::temp_dir()).unwrap_or_else(|e| panic!("{e}"));
		let listener = UnixListener::bind(dir.socket()).unwrap_or_else(|e| panic!("{e}"));
		let seen = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
		let counted = std::sync::Arc::clone(&seen);

		// Bun reads the checks (and may spend them), then drops the connection without answering
		tokio::spawn(async move {
			while let Ok((stream, _)) = listener.accept().await {
				let mut lines = BufReader::new(stream).lines();
				let _ = lines.next_line().await;
				if let Ok(Some(_)) = lines.next_line().await {
					counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
				}
			}
		});

		let socket = LimitSocket::new(dir.socket(), "s3cret".to_owned());
		assert!(matches!(
			socket.ask("{}").await,
			Err(SocketError::Indeterminate(_))
		));
		assert_eq!(seen.load(std::sync::atomic::Ordering::SeqCst), 1);
	}

	#[tokio::test]
	async fn a_wrong_secret_or_no_socket_is_no_answer() {
		let dir = SocketDir::create(&std::env::temp_dir()).unwrap_or_else(|e| panic!("{e}"));
		let missing = LimitSocket::new(dir.socket(), "s3cret".to_owned());
		assert!(matches!(
			missing.ask("{}").await,
			Err(SocketError::Unreachable(_))
		));

		fake_bun(&dir.socket(), "ok", 1000);
		let wrong = LimitSocket::new(dir.socket(), "guess".to_owned());
		// Bun closes it: the write may beat the close, so either failure
		assert!(wrong.ask("{}").await.is_err());
	}

	#[test]
	fn the_directory_goes_when_dropped() {
		let dir = SocketDir::create(&std::env::temp_dir()).unwrap_or_else(|e| panic!("{e}"));
		let path = dir.dir.clone();
		assert!(path.is_dir());
		drop(dir);
		assert!(!path.exists());

		let long = std::env::temp_dir().join("x".repeat(120));
		assert!(SocketDir::create(&long).is_err());
	}
}
