//! sousvide-engine: the Rust front door. See `engine/PLAN.md` and `engine/README.md`.
//!
//! It is the public listener (TLS included), runs the Bun/Astro server as a supervised child on a
//! loopback port and forwards every request it doesn't answer itself to that child.

mod child_link;
mod config;
mod forwarding;
mod log;
mod metrics;
mod proxy;
mod redirect;
mod routes;
mod server;
mod supervisor;
mod tls;

use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::extract::Request;
use http::HeaderValue;
use tokio::net::TcpListener;
use tokio::signal::unix::{SignalKind, signal};
use tokio::sync::watch;
use url::Url;

use sousvide_engine::images::fetch::HttpUpstream;
use sousvide_engine::images::{ImageService, ImageSettings};

use crate::config::{Config, WebCommand, invalid_message};
use sousvide_engine::media::config::MediaConfig;
use sousvide_engine::media::{ChildLink, Media, RequestObserver};

use crate::metrics::{HTTP_DURATION, HTTP_REQUESTS, Metrics};
use crate::proxy::Upstream;
use crate::routes::App;
use crate::server::Finish;
use crate::supervisor::{ChildStatus, Outcome, Stop, Supervisor, child_environment};

/// How long open connections get to finish once a shutdown starts, as long as the child's own wait
/// (`src/server/lifecycle.ts`).
const DRAIN: Duration = Duration::from_secs(10);

fn main() -> ExitCode {
	let env = config::snapshot(std::env::vars());

	let config = match config::parse(&env) {
		Ok(config) => config,
		Err(error) => {
			eprintln!("{error}");
			return ExitCode::FAILURE;
		}
	};

	let runtime = match tokio::runtime::Builder::new_multi_thread()
		.enable_all()
		.build()
	{
		Ok(runtime) => runtime,
		Err(error) => {
			eprintln!("[engine] cannot start the runtime: {error}");
			return ExitCode::FAILURE;
		}
	};

	runtime.block_on(run(config))
}

/// The directory to run the child in: `SOUSVIDE_WEB_DIR`, else the first of `.`, `packages/app` and
/// `../packages/app` that holds `src/start.ts` (the image's working directory, the repository root and
/// `engine/`).
fn web_dir(config: &Config) -> Result<PathBuf, String> {
	if let Some(dir) = &config.web_dir {
		return Ok(dir.clone());
	}

	let found = [".", "packages/app", "../packages/app"]
		.into_iter()
		.map(PathBuf::from)
		.find(|dir| dir.join("src/start.ts").is_file());

	match (found, &config.web_command) {
		(Some(dir), _) => Ok(dir),
		(None, WebCommand::Shell(_)) => Ok(PathBuf::from(".")),
		(None, WebCommand::Bun) => Err(invalid_message(&[config::Issue {
			path: "SOUSVIDE_WEB_DIR".to_owned(),
			message:
				"no src/start.ts in ., packages/app or ../packages/app; set it to the app package"
					.to_owned(),
		}])),
	}
}

/// The app's version from its `package.json`, else the engine's.
fn app_version(dir: &Path) -> String {
	std::fs::read(dir.join("package.json"))
		.ok()
		.and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
		.and_then(|package| package.get("version")?.as_str().map(str::to_owned))
		.unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_owned())
}

fn random_secret() -> Result<String, String> {
	let mut bytes = [0_u8; 32];
	getrandom::fill(&mut bytes)
		.map_err(|error| format!("[engine] no randomness for the secret: {error}"))?;

	Ok(bytes
		.iter()
		.fold(String::with_capacity(64), |mut text, byte| {
			let _ = write!(text, "{byte:02x}");
			text
		}))
}

/// The image routes, when `images` is among the features the engine serves. Paths resolve against
/// the child's directory, as Bun resolves them.
fn image_service(config: &Config, dir: &Path) -> Result<Option<Arc<ImageService>>, String> {
	if !config.features.iter().any(|feature| feature == "images") {
		return Ok(None);
	}

	let env = config::snapshot(std::env::vars());
	let https = config.tls.is_some()
		|| config
			.public_origin
			.as_ref()
			.is_some_and(|origin| origin.scheme() == "https");
	let base = std::path::absolute(dir).unwrap_or_else(|_| dir.to_path_buf());
	let settings = ImageSettings::from_env(|key| env.get(key).cloned(), &base, https)?;
	let upstream = HttpUpstream::new(settings.upstream_override.clone())?;

	Ok(Some(Arc::new(ImageService::new(
		settings,
		Arc::new(upstream),
	))))
}

async fn bind(host: &str, port: u16) -> Result<TcpListener, String> {
	let address = tokio::net::lookup_host((host, port))
		.await
		.ok()
		.and_then(|mut addresses| addresses.next())
		.ok_or_else(|| format!("[engine] cannot resolve {host}"))?;

	TcpListener::bind(address)
		.await
		.map_err(|error| format!("[engine] cannot listen on {address}: {error}"))
}

/// The first SIGTERM or SIGINT.
async fn signalled(
	terminate: &mut tokio::signal::unix::Signal,
	interrupt: &mut tokio::signal::unix::Signal,
) -> &'static str {
	tokio::select! {
		_ = terminate.recv() => "SIGTERM",
		_ = interrupt.recv() => "SIGINT",
	}
}

#[expect(
	clippy::too_many_lines,
	reason = "the boot and shutdown order reads best in one place"
)]
async fn run(config: Config) -> ExitCode {
	let tls = match config.tls.as_ref().map(tls::acceptor).transpose() {
		Ok(tls) => tls,
		Err(error) => {
			eprintln!("{error}");
			return ExitCode::FAILURE;
		}
	};

	// `src/start.ts` checks this against the port it ends up on, which may come from PORT
	let redirect = match (config.http_redirect_port, &config.public_origin) {
		(Some(port), Some(origin)) if tls.is_some() => {
			if port == config.port {
				eprintln!(
					"Invalid configuration:\nSOUSVIDE_HTTP_REDIRECT_PORT: must differ from the port the server listens on, {}",
					config.port
				);
				return ExitCode::FAILURE;
			}

			Some((port, origin.clone()))
		}
		_ => None,
	};

	let dir = match web_dir(&config) {
		Ok(dir) => dir,
		Err(error) => {
			eprintln!("{error}");
			return ExitCode::FAILURE;
		}
	};

	let images = match image_service(&config, &dir) {
		Ok(images) => images,
		Err(error) => {
			eprintln!("{error}");
			return ExitCode::FAILURE;
		}
	};

	let secret = match random_secret() {
		Ok(secret) => secret,
		Err(error) => {
			eprintln!("{error}");
			return ExitCode::FAILURE;
		}
	};

	let (Ok(mut terminate), Ok(mut interrupt)) = (
		signal(SignalKind::terminate()),
		signal(SignalKind::interrupt()),
	) else {
		eprintln!("[engine] cannot install signal handlers");
		return ExitCode::FAILURE;
	};

	let main_listener = match bind(&config.host, config.port).await {
		Ok(listener) => listener,
		Err(error) => {
			eprintln!("{error}");
			return ExitCode::FAILURE;
		}
	};

	let redirect_listener = match &redirect {
		Some((port, _)) => match bind(&config.redirect_host, *port).await {
			Ok(listener) => Some(listener),
			Err(error) => {
				eprintln!("{error}");
				return ExitCode::FAILURE;
			}
		},
		None => None,
	};

	let config = Arc::new(config);
	let metrics = Arc::new(Metrics::new());
	let upstream = Upstream::new(config.web_port, secret.clone());
	let (status_tx, status_rx) = watch::channel(ChildStatus::Starting);
	let (stop_tx, stop_rx) = watch::channel(Stop::Running);
	let (shutdown_tx, shutdown_rx) = watch::channel(false);
	let proto = if tls.is_some() { "https" } else { "http" };

	let media = if config.features.iter().any(|feature| feature == "proxy") {
		let https = tls.is_some()
			|| config
				.public_origin
				.as_ref()
				.is_some_and(|origin| origin.scheme() == "https");
		let built = MediaConfig::from_env(|name| std::env::var(name).ok(), &dir, https).and_then(
			|media_config| {
				let observer_metrics = Arc::clone(&metrics);
				let observer: RequestObserver = Box::new(move |route, method, status, seconds| {
					let status = status.to_string();
					observer_metrics.inc(
						HTTP_REQUESTS,
						&[("route", route), ("method", method), ("status", &status)],
						1.0,
					);
					observer_metrics.observe(HTTP_DURATION, &[("route", route)], seconds);
				});

				Media::new(
					media_config,
					ChildLink {
						port: config.web_port,
						secret: secret.clone(),
					},
					Some(observer),
				)
			},
		);

		match built {
			Ok(media) => Some(media),
			Err(error) => {
				eprintln!("[engine] cannot serve the media routes: {error}");
				return ExitCode::FAILURE;
			}
		}
	} else {
		None
	};

	let supervisor = Supervisor {
		command: config.web_command.clone(),
		env: child_environment(
			std::env::vars(),
			config.web_port,
			&secret,
			tls.is_some(),
			&config.features,
		),
		dir: dir.clone(),
		upstream: upstream.clone(),
		liveness: config.liveness,
		metrics: Arc::clone(&metrics),
		status: status_tx,
	};

	let mut supervised = tokio::spawn(supervisor.run(stop_rx));

	let app = Arc::new(App {
		config: Arc::clone(&config),
		upstream,
		metrics: Arc::clone(&metrics),
		status: status_rx,
		version: app_version(&dir),
		proto,
		images,
		media,
	});

	let hsts = config
		.hsts
		.as_deref()
		.and_then(|value| HeaderValue::from_str(value).ok());
	let mut servers = Vec::new();

	log::info(format_args!(
		"listening on {proto}://{} (web process on 127.0.0.1:{})",
		main_listener
			.local_addr()
			.map_or_else(|_| config.port.to_string(), |address| address.to_string()),
		config.web_port
	));

	servers.push(tokio::spawn(server::serve(
		main_listener,
		tls,
		routes::router(app),
		Finish::new(hsts, Some(Arc::clone(&metrics))),
		shutdown_rx.clone(),
		DRAIN,
	)));

	if let (Some(listener), Some((_, origin))) = (redirect_listener, redirect) {
		let origin: Arc<Url> = Arc::new(origin);
		let router = Router::new().fallback(move |request: Request| {
			let origin = Arc::clone(&origin);
			async move { redirect::respond(&request, &origin) }
		});

		servers.push(tokio::spawn(server::serve(
			listener,
			None,
			router,
			Finish::new(None, None),
			shutdown_rx.clone(),
			DRAIN,
		)));
	}

	// Run until a signal, or until the child fails before it ever answered
	let failed_at_boot = tokio::select! {
		name = signalled(&mut terminate, &mut interrupt) => {
			log::info(format_args!("{name} received — draining requests, then stopping the web process"));
			None
		}
		outcome = &mut supervised => match outcome {
			Ok(Outcome::FailedAtBoot(code)) => Some(code),
			Ok(Outcome::Stopped { .. }) | Err(_) => Some(1),
		},
	};

	// 1. Stop accepting and drain the engine's own requests while the child still serves them
	let _ = shutdown_tx.send(true);
	let drained = async {
		for server in &mut servers {
			let _ = server.await;
		}
	};

	let hurried = tokio::select! {
		() = drained => false,
		_ = signalled(&mut terminate, &mut interrupt) => true,
	};

	if hurried {
		for server in &servers {
			server.abort();
		}
	}

	if let Some(code) = failed_at_boot {
		return ExitCode::from(u8::try_from(code).unwrap_or(1));
	}

	// 2. Then stop the child: SIGTERM and its own drain, or a kill on another signal
	let _ = stop_tx.send(Stop::Graceful);

	let outcome = tokio::select! {
		outcome = &mut supervised => outcome,
		_ = signalled(&mut terminate, &mut interrupt) => {
			let _ = stop_tx.send(Stop::Now);
			(&mut supervised).await
		}
	};

	match outcome {
		Ok(Outcome::Stopped { clean: true }) => ExitCode::SUCCESS,
		Ok(Outcome::FailedAtBoot(code)) => ExitCode::from(u8::try_from(code).unwrap_or(1)),
		Ok(Outcome::Stopped { clean: false }) | Err(_) => ExitCode::FAILURE,
	}
}
