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
use std::io::Write as _;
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

use sousvide_engine::db::{Database, DbSettings};
use sousvide_engine::images::fetch::HttpUpstream;
use sousvide_engine::images::{ImageService, ImageSettings};
use sousvide_engine::jobs::{JobContext, Lease, Runner, STOP_WAIT};

use crate::config::{Config, WebCommand, invalid_message};
use sousvide_engine::api::bun_socket::SocketDir;
use sousvide_engine::api::{Api, DeliveryObserver};
use sousvide_engine::auth::session_store::SqliteSessionStore;
use sousvide_engine::media::config::MediaConfig;
use sousvide_engine::media::{ChildLink, Media, RequestObserver};

use crate::metrics::{HTTP_DURATION, HTTP_REQUESTS, INVALIDATIONS_UNDELIVERED, Metrics};
use crate::proxy::Upstream;
use crate::routes::App;
use crate::server::Finish;
use crate::supervisor::{ChildStatus, Outcome, Stop, Supervisor, child_environment};

/// How long open connections get to finish once a shutdown starts, as long as the child's own wait
/// (`src/server/lifecycle.ts`).
const DRAIN: Duration = Duration::from_secs(10);

/// `sousvide-engine --owned-features` prints the features it would take over, comma-separated, and
/// exits.
const OWNED_FEATURES_FLAG: &str = "--owned-features";

fn main() -> ExitCode {
	let env = config::snapshot(std::env::vars());

	let config = match config::parse(&env) {
		Ok(config) => config,
		Err(error) => {
			eprintln!("{error}");
			return ExitCode::FAILURE;
		}
	};

	// The features this environment gives the engine, as its child gets them in
	// `SOUSVIDE_ENGINE_OWNS`. The image's `sousvide-admin` runs beside the engine, not under it, and
	// reads them here so it stands down where the child would (it doesn't migrate the database).
	if std::env::args().nth(1).as_deref() == Some(OWNED_FEATURES_FLAG) {
		let _ = writeln!(std::io::stdout().lock(), "{}", config.features.join(","));
		return ExitCode::SUCCESS;
	}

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

/// Counts a request the engine answered itself in the request metrics, under its Astro route.
fn request_observer(metrics: &Arc<Metrics>) -> RequestObserver {
	let metrics = Arc::clone(metrics);

	Box::new(move |route, method, status, seconds| {
		let status = status.to_string();
		metrics.inc(
			HTTP_REQUESTS,
			&[("route", route), ("method", method), ("status", &status)],
			1.0,
		);
		metrics.observe(HTTP_DURATION, &[("route", route)], seconds);
	})
}

/// Counts the invalidations Bun didn't take at once, by what became of them.
fn delivery_observer(metrics: &Arc<Metrics>) -> DeliveryObserver {
	let metrics = Arc::clone(metrics);

	Box::new(move |outcome, count| {
		metrics.inc(
			INVALIDATIONS_UNDELIVERED,
			&[("outcome", outcome.label())],
			f64::from(count),
		);
	})
}

fn serves(config: &Config, feature: &str) -> bool {
	config.features.iter().any(|name| name == feature)
}

/// The engine's one handle on the app's database, when a feature it serves reads or owns it. Paths
/// resolve against the child's directory, as Bun resolves them.
fn database(config: &Config, dir: &Path) -> Option<(Database, DbSettings)> {
	if !["proxy", "images", "migrations"]
		.iter()
		.any(|feature| serves(config, feature))
		&& !config
			.features
			.iter()
			.any(|feature| feature.starts_with("jobs:") || feature.starts_with("api:"))
	{
		return None;
	}

	let env = config::snapshot(std::env::vars());
	let base = std::path::absolute(dir).unwrap_or_else(|_| dir.to_path_buf());
	let settings = DbSettings::from_env(|key| env.get(key).cloned(), &base);

	Some((Database::new(settings.database_path.clone()), settings))
}

/// The job runner with the jobs the engine took over (`jobs:<name>` features), or `None` when it
/// runs none. Every run takes the `engine-jobs` lease first.
fn job_runner(config: &Config, database: Option<&(Database, DbSettings)>) -> Option<Runner> {
	let names: Vec<&str> = config
		.features
		.iter()
		.filter_map(|feature| feature.strip_prefix("jobs:"))
		.collect();
	let (db, settings) = database?;

	if names.is_empty() {
		return None;
	}

	let runner = Runner::new(Some(Lease::new(db.clone())));
	let context = JobContext {
		db: db.clone(),
		backup_dir: settings.backup_dir.clone(),
		stopping: runner.stopping(),
	};

	for name in names {
		match sousvide_engine::jobs::job(name, &context) {
			Some(job) => runner.register(job),
			None => log::warn(format_args!(
				"no job named {name}; jobs:{name} does nothing"
			)),
		}
	}

	Some(runner)
}

/// With the `migrations` feature: applies the migrations Bun would have applied at boot, before Bun
/// starts.
async fn migrate(database: &Database, settings: &DbSettings) -> Result<(), String> {
	let report = database
		.migrate(settings.migrations_path.clone())
		.await
		.map_err(|error| {
			format!(
				"[engine] cannot migrate the database {}: {error}",
				settings.database_path.display()
			)
		})?;

	if report.applied.is_empty() {
		log::info(format_args!(
			"database is up to date ({} migrations)",
			report.already
		));
	} else {
		log::info(format_args!(
			"migrated the database: applied {} ({}), {} already applied",
			report.applied.len(),
			report.applied.join(", "),
			report.already
		));
	}

	Ok(())
}

/// The image routes, when `images` is among the features the engine serves. Paths resolve against
/// the child's directory, as Bun resolves them.
fn image_service(
	config: &Config,
	dir: &Path,
	database: Option<&Database>,
) -> Result<Option<Arc<ImageService>>, String> {
	if !serves(config, "images") {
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
	let database = database.map_or_else(
		|| Database::new(settings.database_path.clone()),
		Database::clone,
	);

	Ok(Some(Arc::new(ImageService::with_database(
		settings,
		Arc::new(upstream),
		database,
	))))
}

/// Listens on the first address `host` resolves to that can be bound, as Node's `server.listen`
/// does (`localhost` may resolve to `::1` on a machine without IPv6, then `127.0.0.1` works).
async fn bind(host: &str, port: u16) -> Result<TcpListener, String> {
	TcpListener::bind((host, port))
		.await
		.map_err(|error| format!("[engine] cannot listen on {host}:{port}: {error}"))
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

	sousvide_engine::set_app_version(&app_version(&dir));

	let database = database(&config, &dir);
	let owned_database = if serves(&config, "migrations") {
		database.as_ref().map(|(database, _)| database.clone())
	} else {
		None
	};

	// Before the child starts: Bun skips its own migration when the engine owns them
	if let (Some(owned), Some((_, settings))) = (&owned_database, &database)
		&& let Err(error) = migrate(owned, settings).await
	{
		eprintln!("{error}");
		return ExitCode::FAILURE;
	}

	let jobs = job_runner(&config, database.as_ref());
	let database = database.map(|(database, _)| database);

	let images = match image_service(&config, &dir, database.as_ref()) {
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

	let serves_api = config
		.features
		.iter()
		.any(|feature| feature.starts_with("api:"));
	// Bun's limits socket (`api::bun_socket`), held until the engine exits; without it the API spends
	// Bun's limits over HTTP
	let socket_dir = if serves_api {
		SocketDir::create(&std::env::temp_dir())
			.inspect_err(|error| {
				eprintln!("[engine] no limits socket, limits go over HTTP: {error}");
			})
			.ok()
	} else {
		None
	};
	let socket = socket_dir.as_ref().map(SocketDir::socket);
	let (media, api) = if serves(&config, "proxy") || serves_api {
		let https = tls.is_some()
			|| config
				.public_origin
				.as_ref()
				.is_some_and(|origin| origin.scheme() == "https");
		let child = ChildLink {
			port: config.web_port,
			secret: secret.clone(),
			socket: socket.clone(),
		};
		let built = MediaConfig::from_env(|name| std::env::var(name).ok(), &dir, https).and_then(
			|media_config| {
				let database = database
					.clone()
					.unwrap_or_else(|| Database::new(media_config.database_path.clone()));
				// One identity cache for the media and API routes, so both see the same view
				let store = Arc::new(SqliteSessionStore::new(database.clone()));
				let api = if serves_api {
					Api::new(
						media_config.clone(),
						database,
						Arc::clone(&store),
						child.clone(),
						&config.features,
						Some(request_observer(&metrics)),
						Some(delivery_observer(&metrics)),
					)?
				} else {
					None
				};
				let media = if serves(&config, "proxy") {
					Some(Media::new(
						media_config,
						store,
						child,
						Some(request_observer(&metrics)),
					)?)
				} else {
					None
				};

				Ok((media, api))
			},
		);

		match built {
			Ok(built) => built,
			Err(error) => {
				eprintln!("[engine] cannot serve the media and API routes: {error}");
				return ExitCode::FAILURE;
			}
		}
	} else {
		(None, None)
	};

	let mut child_env = child_environment(
		std::env::vars(),
		config.web_port,
		&secret,
		tls.is_some(),
		&config.features,
	);

	if let Some(socket) = &socket {
		child_env.insert(
			"SOUSVIDE_ENGINE_SOCKET".to_owned(),
			socket.display().to_string(),
		);
	}

	let supervisor = Supervisor {
		command: config.web_command.clone(),
		env: child_env,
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
		version: sousvide_engine::app_version().to_owned(),
		proto,
		images,
		media,
		api,
		owned_database: owned_database.clone(),
		jobs: jobs.clone(),
		bench: std::env::var("SOUSVIDE_BENCH").as_deref() == Ok("1"),
	});

	// Jobs touch only the database, which is migrated by now; the first runs come a minute or more
	// from now (`firstDelayMs`, intervals)
	if let Some(jobs) = &jobs {
		jobs.start();
	}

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

	// 1. Stop accepting and drain the engine's own requests while the child still serves them. Jobs
	// stop being scheduled now; running ones are told and get up to 10 s, alongside the drain
	let _ = shutdown_tx.send(true);
	let jobs_stopped = jobs.map(|jobs| tokio::spawn(async move { jobs.stop(STOP_WAIT).await }));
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
		if let Some(stopped) = jobs_stopped {
			let _ = stopped.await;
		}

		close_database(database.as_ref(), owned_database.is_some()).await;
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

	// 3. Bun has exited and closed its connection, and the jobs are done: the engine closes the
	// database last
	if let Some(stopped) = jobs_stopped {
		let _ = stopped.await;
	}

	close_database(database.as_ref(), owned_database.is_some()).await;

	match outcome {
		Ok(Outcome::Stopped { clean: true }) => ExitCode::SUCCESS,
		Ok(Outcome::FailedAtBoot(code)) => ExitCode::from(u8::try_from(code).unwrap_or(1)),
		Ok(Outcome::Stopped { clean: false }) | Err(_) => ExitCode::FAILURE,
	}
}

/// Closes the engine's connections once the child is gone. When the engine owns the database it
/// folds the WAL back first (`wal_checkpoint(TRUNCATE)`), which Bun leaves to it in that case.
async fn close_database(database: Option<&Database>, owned: bool) {
	let Some(database) = database else {
		return;
	};

	if owned {
		log::info(format_args!("checkpointing WAL and closing SQLite"));
	}

	if let Err(error) = database.close(owned).await {
		log::warn(format_args!("closing SQLite: {error}"));
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[tokio::test]
	async fn bind_moves_on_to_the_next_address_a_host_resolves_to() {
		let addresses: Vec<std::net::SocketAddr> = tokio::net::lookup_host(("localhost", 0))
			.await
			.map_or_else(|_| Vec::new(), Iterator::collect);

		let [first, ..] = addresses.as_slice() else {
			return;
		};

		if addresses.len() < 2 {
			eprintln!("skipped: localhost resolves to one address here");
			return;
		}

		// Take a port on the first address only; the second is free on that port
		let taken = TcpListener::bind(*first)
			.await
			.unwrap_or_else(|e| panic!("{e}"));
		let port = taken.local_addr().unwrap_or_else(|e| panic!("{e}")).port();
		let listener = bind("localhost", port)
			.await
			.unwrap_or_else(|e| panic!("{e}"));
		let bound = listener.local_addr().unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(bound.port(), port);
		assert_ne!(bound.ip(), first.ip());
	}
}
