//! Runs the Bun web process (`bun src/start.ts`) as a child on a loopback port: spawns it with the
//! environment the engine derives for it, waits until it answers, restarts it with backoff when it
//! dies, and stops it on shutdown.
//!
//! The child's stdout and stderr are the engine's own (inherited), so its log lines pass through
//! unchanged. It runs in its own process group, so a terminal's Ctrl-C reaches only the engine, which
//! then stops the child after draining its own requests.
//!
//! Once the child has answered, a watchdog checks `/healthz` on a connection of its own every
//! [`Liveness::interval`]. A child that misses [`Liveness::failures`] checks in a row (its event loop
//! is stuck, say) is stopped like a child that exited, and restarted with the same backoff.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

use nix::sys::signal::{Signal, kill};
use nix::unistd::Pid;
use tokio::process::{Child, Command};
use tokio::sync::watch;

use crate::child_link::probe;
use crate::config::{Liveness, WebCommand};
use crate::log;
use crate::metrics::{CHILD_HANGS, CHILD_RESTARTS, CHILD_UP, LIVENESS_FAILURES, Metrics};
use crate::proxy::Upstream;

/// The child's address as the engine reaches it. The child trusts it as its proxy.
pub const LOOPBACK: &str = "127.0.0.1";

const INITIAL_BACKOFF: Duration = Duration::from_millis(500);
const MAX_BACKOFF: Duration = Duration::from_secs(30);
/// A child that stayed up this long starts the backoff over when it next dies.
const STABLE_AFTER: Duration = Duration::from_secs(60);
const PROBE_INTERVAL: Duration = Duration::from_millis(100);
const PROBE_DEADLINE: Duration = Duration::from_secs(2);
/// How long a stopping child gets to drain and close its database before it is killed. The child
/// itself waits up to 10 s for its requests.
const STOP_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChildStatus {
	/// Spawned, not answering yet.
	Starting,
	/// Answering requests.
	Ready,
	/// Exited; waiting out the backoff before the next start.
	Down,
	/// Being stopped for shutdown.
	Stopping,
}

/// How far a shutdown has gone.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Stop {
	Running,
	/// Send SIGTERM and wait (bounded) for the child to exit.
	Graceful,
	/// A second signal: kill the child now.
	Now,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
	/// Stopped on request; `clean` when the child exited on its own after SIGTERM.
	Stopped { clean: bool },
	/// The child exited before it ever answered, with this exit code. A broken configuration or build
	/// would otherwise restart forever; the process exits instead, as `bun src/start.ts` would.
	FailedAtBoot(i32),
}

/// The environment for the child: the engine's own, with the listener, TLS and trust settings
/// replaced by those of a plain-HTTP server on loopback behind the engine.
#[must_use]
pub fn child_environment(
	parent: impl IntoIterator<Item = (String, String)>,
	web_port: u16,
	secret: &str,
	engine_tls: bool,
	features: &[String],
) -> BTreeMap<String, String> {
	let mut env: BTreeMap<String, String> = parent.into_iter().collect();

	// The engine terminates TLS and runs the redirect listener; the adapter reads SERVER_* itself
	for name in [
		"SOUSVIDE_TLS_CERT_PATH",
		"SOUSVIDE_TLS_KEY_PATH",
		"SOUSVIDE_HTTP_REDIRECT_PORT",
		"SERVER_CERT_PATH",
		"SERVER_KEY_PATH",
		"SOUSVIDE_WEB_COMMAND",
		"SOUSVIDE_ENGINE_TLS",
		// The engine names its own limits socket, if any
		"SOUSVIDE_ENGINE_SOCKET",
	] {
		env.remove(name);
	}

	let port = web_port.to_string();
	let owns = features.join(",");

	// Both spellings, equal, so the renamed-settings check has nothing to report
	for (name, value) in [
		("HOST", LOOPBACK),
		("SOUSVIDE_HOST", LOOPBACK),
		("PORT", port.as_str()),
		("SOUSVIDE_PORT", port.as_str()),
		("SOUSVIDE_ENGINE_SECRET", secret),
		("SOUSVIDE_ENGINE_OWNS", owns.as_str()),
		// Only the engine connects; it has already resolved the client with the real trust list
		("SOUSVIDE_TRUST_PROXY", "127.0.0.1,::1"),
	] {
		env.insert(name.to_owned(), value.to_owned());
	}

	if engine_tls {
		env.insert("SOUSVIDE_ENGINE_TLS".to_owned(), "on".to_owned());
	}

	env
}

pub struct Supervisor {
	pub command: WebCommand,
	pub dir: PathBuf,
	pub env: BTreeMap<String, String>,
	pub upstream: Upstream,
	pub liveness: Liveness,
	pub metrics: Arc<Metrics>,
	pub status: watch::Sender<ChildStatus>,
}

impl Supervisor {
	fn spawn(&self) -> std::io::Result<Child> {
		let mut command = match &self.command {
			WebCommand::Bun => {
				let mut command = Command::new("bun");
				command.arg("src/start.ts");
				command
			}
			WebCommand::Shell(line) => {
				let mut command = Command::new("/bin/sh");
				command.arg("-c").arg(format!("exec {line}"));
				command
			}
		};

		command
			.current_dir(&self.dir)
			.env_clear()
			.envs(&self.env)
			.stdin(Stdio::null())
			.stdout(Stdio::inherit())
			.stderr(Stdio::inherit())
			.process_group(0)
			.kill_on_drop(true)
			.spawn()
	}

	fn set_status(&self, status: ChildStatus) {
		self.status.send_replace(status);
		self.metrics.set(
			CHILD_UP,
			&[],
			if status == ChildStatus::Ready {
				1.0
			} else {
				0.0
			},
		);
	}

	/// Whether something already listens on the child's port: a child left behind by an engine that
	/// was killed would answer probes with another secret.
	fn port_taken(&self) -> bool {
		std::net::TcpListener::bind((LOOPBACK, self.upstream.port())).is_err()
	}

	/// Runs until `stop` leaves [`Stop::Running`], or until the first child fails before it answered.
	pub async fn run(self, mut stop: watch::Receiver<Stop>) -> Outcome {
		let mut backoff = INITIAL_BACKOFF;
		let mut ever_ready = false;

		loop {
			if *stop.borrow() != Stop::Running {
				return Outcome::Stopped { clean: true };
			}

			if self.port_taken() {
				log::error(format_args!(
					"port {LOOPBACK}:{} for the web process is in use (SOUSVIDE_WEB_PORT)",
					self.upstream.port()
				));

				if !ever_ready {
					return Outcome::FailedAtBoot(1);
				}

				if wait_or_stop(&mut stop, backoff).await {
					return Outcome::Stopped { clean: true };
				}

				backoff = (backoff * 2).min(MAX_BACKOFF);
				continue;
			}

			self.set_status(ChildStatus::Starting);

			let mut child = match self.spawn() {
				Ok(child) => child,
				Err(error) => {
					log::error(format_args!(
						"cannot start the web process in {}: {error}",
						self.dir.display()
					));
					return Outcome::FailedAtBoot(1);
				}
			};

			let started = Instant::now();

			let event = tokio::select! {
				ready = self.wait_ready(&mut child) => match ready {
					Ok(()) => Event::Ready,
					Err(status) => Event::Exited(status),
				},
				() = stopped(&mut stop) => Event::Stop,
			};

			let event = if matches!(event, Event::Ready) {
				ever_ready = true;
				self.set_status(ChildStatus::Ready);
				log::info(format_args!(
					"web process ready on {LOOPBACK}:{} after {} ms",
					self.upstream.port(),
					started.elapsed().as_millis()
				));

				tokio::select! {
					status = child.wait() => Event::Exited(status),
					() = stopped(&mut stop) => Event::Stop,
					() = self.watch_liveness() => Event::Hung,
				}
			} else {
				event
			};

			let exit = match event {
				Event::Exited(status) => status,
				Event::Hung => self.stop_hung(&mut child).await,
				Event::Ready | Event::Stop => return self.terminate(child, &mut stop).await,
			};

			self.set_status(ChildStatus::Down);
			let code = exit_code(exit.as_ref().ok());

			if !ever_ready {
				log::error(format_args!(
					"the web process exited with code {code} before it answered"
				));
				return Outcome::FailedAtBoot(code);
			}

			if started.elapsed() >= STABLE_AFTER {
				backoff = INITIAL_BACKOFF;
			}

			self.metrics.inc(CHILD_RESTARTS, &[], 1.0);
			log::error(format_args!(
				"the web process exited with code {code}; restarting in {} ms",
				backoff.as_millis()
			));

			if wait_or_stop(&mut stop, backoff).await {
				return Outcome::Stopped { clean: true };
			}

			backoff = (backoff * 2).min(MAX_BACKOFF);
		}
	}

	/// Polls `/healthz` until the child answers at all (its status code is for the health routes to
	/// report), or returns how it exited first.
	async fn wait_ready(&self, child: &mut Child) -> Result<(), std::io::Result<ExitStatus>> {
		let mut announced = false;
		let started = Instant::now();

		loop {
			tokio::select! {
				status = child.wait() => return Err(status),
				answer = self.upstream.get("/healthz", &[], true, PROBE_DEADLINE) => {
					if answer.is_ok() {
						return Ok(());
					}
				}
			}

			if !announced && started.elapsed() > Duration::from_secs(30) {
				announced = true;
				log::warn(format_args!(
					"still waiting for the web process to answer on {LOOPBACK}:{}",
					self.upstream.port()
				));
			}

			tokio::select! {
				status = child.wait() => return Err(status),
				() = tokio::time::sleep(PROBE_INTERVAL) => {}
			}
		}
	}

	/// Resolves once the child has missed [`Liveness::failures`] checks in a row; never when the
	/// watchdog is off. A check is a `GET /healthz` on a new connection, so it doesn't queue behind
	/// proxied requests, and any answer counts: a slow page or a burst of requests delays the answer
	/// by milliseconds, while a stuck event loop never answers.
	async fn watch_liveness(&self) {
		let Some(interval) = self.liveness.interval else {
			return std::future::pending().await;
		};
		let mut missed = 0_u32;

		loop {
			tokio::time::sleep(interval).await;

			match probe(
				self.upstream.port(),
				self.upstream.secret(),
				self.liveness.timeout,
			)
			.await
			{
				Ok(_) => {
					if missed > 0 {
						log::info(format_args!(
							"web process answering again after {missed} missed liveness checks"
						));
					}
					missed = 0;
				}
				Err(error) => {
					missed += 1;
					self.metrics.inc(LIVENESS_FAILURES, &[], 1.0);
					log::warn(format_args!(
						"liveness check {missed}/{} failed: {error}",
						self.liveness.failures
					));

					if missed >= self.liveness.failures {
						return;
					}
				}
			}
		}
	}

	/// Stops a child that stopped answering: SIGTERM, which a stuck event loop may never handle, then
	/// SIGKILL after the check timeout. Returns how it exited, for the restart path.
	async fn stop_hung(&self, child: &mut Child) -> std::io::Result<ExitStatus> {
		self.set_status(ChildStatus::Down);
		self.metrics.inc(CHILD_HANGS, &[], 1.0);
		log::error(format_args!(
			"the web process stopped answering ({} liveness checks in a row); stopping it",
			self.liveness.failures
		));

		if let Some(pid) = child.id().and_then(|pid| i32::try_from(pid).ok()) {
			let _ = kill(Pid::from_raw(pid), Signal::SIGTERM);
		}

		if let Ok(status) = tokio::time::timeout(self.liveness.timeout, child.wait()).await {
			return status;
		}

		log::error(format_args!(
			"the web process ignored SIGTERM for {} ms; killing it",
			self.liveness.timeout.as_millis()
		));
		let _ = child.start_kill();
		child.wait().await
	}

	/// SIGTERM, then a bounded wait for the child's own drain; SIGKILL after that or on [`Stop::Now`].
	async fn terminate(&self, mut child: Child, stop: &mut watch::Receiver<Stop>) -> Outcome {
		self.set_status(ChildStatus::Stopping);

		let pid = child
			.id()
			.and_then(|pid| i32::try_from(pid).ok())
			.map(Pid::from_raw);

		if let Some(pid) = pid {
			// The child may have exited already; then there is nothing to signal
			let _ = kill(pid, Signal::SIGTERM);
		}

		let hurry = async {
			while *stop.borrow_and_update() != Stop::Now {
				if stop.changed().await.is_err() {
					std::future::pending::<()>().await;
				}
			}
		};

		let clean = tokio::select! {
			status = child.wait() => {
				let code = exit_code(status.as_ref().ok());
				if code == 0 {
					log::info(format_args!("web process exited with code {code}"));
				} else {
					log::error(format_args!("web process exited with code {code}"));
				}
				code == 0
			}
			() = tokio::time::sleep(STOP_TIMEOUT) => {
				log::error(format_args!("web process still running after {} s; killing it", STOP_TIMEOUT.as_secs()));
				false
			}
			() = hurry => {
				log::warn(format_args!("second signal: killing the web process"));
				false
			}
		};

		if !clean {
			let _ = child.kill().await;
		}

		self.set_status(ChildStatus::Down);
		Outcome::Stopped { clean }
	}
}

/// What a child did while the supervisor waited on it.
#[derive(Debug)]
enum Event {
	Ready,
	Exited(std::io::Result<ExitStatus>),
	/// Missed too many liveness checks in a row.
	Hung,
	Stop,
}

/// An exit code for logs and for the engine's own exit: the child's code, or 128 + signal number.
fn exit_code(status: Option<&ExitStatus>) -> i32 {
	use std::os::unix::process::ExitStatusExt as _;

	status.map_or(1, |status| {
		status
			.code()
			.or_else(|| status.signal().map(|signal| 128 + signal))
			.unwrap_or(1)
	})
}

/// Resolves once `stop` leaves [`Stop::Running`] (or its sender is gone).
async fn stopped(stop: &mut watch::Receiver<Stop>) {
	while *stop.borrow_and_update() == Stop::Running {
		if stop.changed().await.is_err() {
			return;
		}
	}
}

/// Sleeps for `delay`; `true` when a stop came first.
async fn wait_or_stop(stop: &mut watch::Receiver<Stop>, delay: Duration) -> bool {
	tokio::select! {
		() = tokio::time::sleep(delay) => false,
		() = stopped(stop) => true,
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn parent(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
		pairs
			.iter()
			.map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
			.collect()
	}

	#[test]
	fn child_environment_listens_on_loopback_without_tls() {
		let env = child_environment(
			parent(&[
				("SOUSVIDE_HOST", "0.0.0.0"),
				("SOUSVIDE_PORT", "443"),
				("PORT", "8080"),
				("SOUSVIDE_TLS_CERT_PATH", "/cert.pem"),
				("SOUSVIDE_TLS_KEY_PATH", "/key.pem"),
				("SOUSVIDE_HTTP_REDIRECT_PORT", "80"),
				("SOUSVIDE_TRUST_PROXY", "10.0.0.0/8"),
				("SOUSVIDE_DATABASE_PATH", "/data/sousvide.db"),
				("SOUSVIDE_ENGINE_TLS", "on"),
			]),
			7677,
			"secret",
			false,
			&["proxy".to_owned(), "images".to_owned()],
		);

		assert_eq!(env.get("HOST").map(String::as_str), Some("127.0.0.1"));
		assert_eq!(
			env.get("SOUSVIDE_HOST").map(String::as_str),
			Some("127.0.0.1")
		);
		assert_eq!(env.get("PORT").map(String::as_str), Some("7677"));
		assert_eq!(env.get("SOUSVIDE_PORT").map(String::as_str), Some("7677"));
		assert_eq!(
			env.get("SOUSVIDE_ENGINE_SECRET").map(String::as_str),
			Some("secret")
		);
		assert_eq!(
			env.get("SOUSVIDE_ENGINE_OWNS").map(String::as_str),
			Some("proxy,images")
		);
		assert_eq!(
			env.get("SOUSVIDE_TRUST_PROXY").map(String::as_str),
			Some("127.0.0.1,::1")
		);
		assert_eq!(
			env.get("SOUSVIDE_DATABASE_PATH").map(String::as_str),
			Some("/data/sousvide.db")
		);

		for removed in [
			"SOUSVIDE_TLS_CERT_PATH",
			"SOUSVIDE_TLS_KEY_PATH",
			"SOUSVIDE_HTTP_REDIRECT_PORT",
			"SOUSVIDE_ENGINE_TLS",
		] {
			assert!(!env.contains_key(removed), "{removed}");
		}
	}

	#[test]
	fn child_environment_says_when_the_engine_terminates_tls() {
		let env = child_environment(Vec::new(), 7677, "s", true, &[]);

		assert_eq!(
			env.get("SOUSVIDE_ENGINE_TLS").map(String::as_str),
			Some("on")
		);
	}
}
