//! `PUT /api/account/password` and `DELETE /api/account` through the real `api:account` routes, on
//! a migrated database and against a fake Bun: each write and every revocation it brings are one
//! transaction. A failure anywhere in it leaves the password, the account and every session as they
//! were; success changes them all, and tells Bun.

use std::convert::Infallible;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use axum::body::Body;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use bytes::Bytes;
use hmac::{Hmac, Mac};
use http::{Method, Request, Response, StatusCode};
use http_body_util::BodyExt as _;
use hyper::body::Incoming;
use hyper_util::rt::TokioIo;
use rusqlite::{Connection, params};
use sha2::Sha256;
use sousvide_engine::api::areas::account::{self, password};
use sousvide_engine::api::{Api, Outcome, Setup};
use sousvide_engine::auth::secrets::kid;
use sousvide_engine::auth::session_store::SqliteSessionStore;
use sousvide_engine::db::Database;
use sousvide_engine::media::ChildLink;
use sousvide_engine::media::config::MediaConfig;

const AUTH_SECRET: &str = "account-password-test-auth-secret-0123456789";
const ENGINE_SECRET: &str = "account-password-test-engine-secret";
const OLD: &str = "old horse battery";
const NEW: &str = "new staple 4821x";
const DAY_MS: i64 = 86_400_000;

fn ok<T, E: std::fmt::Display>(result: Result<T, E>) -> T {
	result.unwrap_or_else(|error| panic!("{error}"))
}

/// A fake Bun that lets every limit and sign-in check through and records the invalidations.
async fn fake_bun() -> (u16, Arc<Mutex<Vec<serde_json::Value>>>) {
	let listener = ok(tokio::net::TcpListener::bind(("127.0.0.1", 0)).await);
	let port = listener.local_addr().map_or(0, |address| address.port());
	let events: Arc<Mutex<Vec<serde_json::Value>>> = Arc::default();
	let recording = Arc::clone(&events);

	tokio::spawn(async move {
		loop {
			let Ok((stream, _)) = listener.accept().await else {
				continue;
			};
			let recording = Arc::clone(&recording);
			let service = hyper::service::service_fn(move |request: Request<Incoming>| {
				let recording = Arc::clone(&recording);
				async move {
					let path = request.uri().path().to_owned();
					let body = request
						.into_body()
						.collect()
						.await
						.map_or_else(|_| Bytes::new(), http_body_util::Collected::to_bytes);
					let mut response = Response::new(Body::from(r#"{"retryAfter":null}"#));

					if path == "/api/engine/invalidate" {
						let parsed: serde_json::Value =
							serde_json::from_slice(&body).unwrap_or_default();
						recording
							.lock()
							.unwrap_or_else(PoisonError::into_inner)
							.extend(parsed["events"].as_array().cloned().unwrap_or_default());
						response = Response::new(Body::empty());
						*response.status_mut() = StatusCode::NO_CONTENT;
					}

					Ok::<_, Infallible>(response)
				}
			});
			tokio::spawn(async move {
				let _ = hyper::server::conn::http1::Builder::new()
					.serve_connection(TokioIo::new(stream), service)
					.await;
			});
		}
	});

	(port, events)
}

/// A migrated database in a directory of its own, with alice, two of her sessions and one API token.
async fn database(dir: &Path) -> PathBuf {
	let _ = std::fs::remove_dir_all(dir);
	ok(std::fs::create_dir_all(dir));
	let path = dir.join("app.db");
	let migrations =
		Path::new(env!("CARGO_MANIFEST_DIR")).join("../packages/app/src/db/migrations");
	ok(Database::new(path.clone()).migrate(migrations).await);

	let connection = ok(Connection::open(&path));
	let now = now_ms();
	let hash = password::hash(OLD).unwrap_or_else(|| panic!("hashes"));
	ok(connection.execute(
		"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES ('u-alice', 'alice', ?, ?, ?)",
		params![hash, now, now],
	));

	for session in ["s-current", "s-other"] {
		ok(connection.execute(
			"INSERT INTO sessions (id, userId, expiresAt, createdAt, lastUsedAt, client) VALUES (?, 'u-alice', ?, ?, ?, 'web')",
			params![session, now + DAY_MS, now, now],
		));
	}

	ok(connection.execute(
		"INSERT INTO api_tokens (id, userId, hash, scopes, label, createdAt, lastUsedAt) VALUES ('t1', 'u-alice', 'h1', '[]', 'app', ?, ?)",
		params![now, now],
	));

	path
}

fn now_ms() -> i64 {
	i64::try_from(
		std::time::SystemTime::now()
			.duration_since(std::time::UNIX_EPOCH)
			.map_or(0, |elapsed| elapsed.as_millis()),
	)
	.unwrap_or(i64::MAX)
}

/// An access token for alice's current session, as `signAccess` makes it.
fn access_token() -> String {
	let issued_at = now_ms() / 1000;
	let header = format!(r#"{{"alg":"HS256","kid":"{}"}}"#, kid(AUTH_SECRET));
	let payload = format!(
		r#"{{"sid":"s-current","sub":"u-alice","iat":{issued_at},"exp":{}}}"#,
		issued_at + 600
	);
	let input = format!(
		"{}.{}",
		URL_SAFE_NO_PAD.encode(header),
		URL_SAFE_NO_PAD.encode(payload)
	);
	let mut mac = ok(<Hmac<Sha256> as Mac>::new_from_slice(
		AUTH_SECRET.as_bytes(),
	));
	mac.update(input.as_bytes());

	format!(
		"{input}.{}",
		URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
	)
}

fn api(dir: &Path, database: &Path, port: u16) -> Api {
	let database_path = database.display().to_string();
	let env = |name: &str| match name {
		"SOUSVIDE_ACCESS" => Some("private".to_owned()),
		"SOUSVIDE_AUTH_SECRETS" => Some(AUTH_SECRET.to_owned()),
		"SOUSVIDE_DATABASE_PATH" => Some(database_path.clone()),
		_ => None,
	};
	let config = ok(MediaConfig::from_env(env, dir, false));
	let database = Database::new(config.database_path.clone());

	ok(Api::with_routes(
		Setup {
			config,
			store: Arc::new(SqliteSessionStore::new(database.clone())),
			database,
			child: ChildLink {
				port,
				secret: ENGINE_SECRET.to_owned(),
				socket: None,
			},
			features: &["api:account".to_owned()],
			observer: None,
			deliveries: None,
		},
		account::routes(),
	))
}

/// Alice's request, signed in on her current session.
async fn send(api: &Api, method: Method, path: &str, body: String) -> StatusCode {
	let request = ok(Request::builder()
		.method(method)
		.uri(path)
		.header("host", "app.test")
		.header("origin", "http://app.test")
		.header("authorization", format!("Bearer {}", access_token()))
		.header("content-type", "application/json")
		.body(Body::from(body)));

	match api.handle(request, "203.0.113.9", "http").await {
		Outcome::Response(response) => response.status(),
		Outcome::Forward(_) => panic!("forwarded to Bun"),
	}
}

async fn change_password(api: &Api) -> StatusCode {
	let body = format!(r#"{{"currentPassword":"{OLD}","newPassword":"{NEW}"}}"#);

	send(api, Method::PUT, "/api/account/password", body).await
}

fn trigger(database: &Path, sql: &str) {
	ok(Connection::open(database).and_then(|connection| connection.execute_batch(sql)));
}

/// The stored hash, the sessions still live, and the API tokens still live.
fn state(database: &Path) -> (String, Vec<String>, i64) {
	let connection = ok(Connection::open(database));
	let hash: String = ok(connection.query_row(
		"SELECT passwordHash FROM users WHERE id = 'u-alice'",
		[],
		|row| row.get(0),
	));
	let live: Vec<String> = ok(ok(
		connection.prepare("SELECT id FROM sessions WHERE revokedAt IS NULL ORDER BY id")
	)
	.query_map([], |row| row.get(0))
	.and_then(Iterator::collect));
	let tokens: i64 = ok(connection.query_row(
		"SELECT count(*) FROM api_tokens WHERE revokedAt IS NULL",
		[],
		|row| row.get(0),
	));

	(hash, live, tokens)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_password_change_commits_with_every_revocation_or_not_at_all() {
	let dir =
		std::env::temp_dir().join(format!("sousvide-account-password-{}", std::process::id()));
	let database = database(&dir).await;
	let (port, events) = fake_bun().await;
	let api = api(&dir, &database, port);
	let (old_hash, _, _) = state(&database);

	// The last step of the change fails: nothing of it may stay
	trigger(
		&database,
		"CREATE TRIGGER refuse_token_revocation BEFORE UPDATE OF revokedAt ON api_tokens BEGIN SELECT RAISE(ABORT, 'injected failure'); END",
	);

	assert_eq!(
		change_password(&api).await,
		StatusCode::INTERNAL_SERVER_ERROR
	);
	assert_eq!(
		state(&database),
		(
			old_hash.clone(),
			vec!["s-current".to_owned(), "s-other".to_owned()],
			1
		)
	);
	assert!(password::verify(OLD, &old_hash));
	assert_eq!(
		events.lock().unwrap_or_else(PoisonError::into_inner).len(),
		0
	);

	trigger(&database, "DROP TRIGGER refuse_token_revocation");

	assert_eq!(change_password(&api).await, StatusCode::NO_CONTENT);
	let (new_hash, live, tokens) = state(&database);
	assert!(password::verify(NEW, &new_hash));
	assert_eq!((live, tokens), (vec!["s-current".to_owned()], 0));

	let kinds: Vec<String> = events
		.lock()
		.unwrap_or_else(PoisonError::into_inner)
		.iter()
		.map(|event| {
			format!(
				"{} {}",
				event["kind"].as_str().unwrap_or_default(),
				event["sessionId"]
					.as_str()
					.or_else(|| event["userId"].as_str())
					.unwrap_or_default()
			)
		})
		.collect();
	assert_eq!(
		kinds,
		[
			"user u-alice",
			"session-revoked s-other",
			"api-tokens-of-user u-alice",
			"basic-auth-of-user u-alice",
			"pairings-of-user u-alice",
		]
	);

	let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_account_goes_with_its_sessions_revoked_or_not_at_all() {
	let dir = std::env::temp_dir().join(format!("sousvide-account-delete-{}", std::process::id()));
	let database = database(&dir).await;
	let (port, events) = fake_bun().await;
	let api = api(&dir, &database, port);
	let body = format!(r#"{{"username":"alice","password":"{OLD}"}}"#);
	let (hash, _, _) = state(&database);

	// The account's row refuses to go: its sessions must not be revoked either
	trigger(
		&database,
		"CREATE TRIGGER refuse_user_delete BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT, 'injected failure'); END",
	);

	assert_eq!(
		send(&api, Method::DELETE, "/api/account", body.clone()).await,
		StatusCode::INTERNAL_SERVER_ERROR
	);
	assert_eq!(
		state(&database),
		(hash, vec!["s-current".to_owned(), "s-other".to_owned()], 1)
	);
	assert_eq!(
		events.lock().unwrap_or_else(PoisonError::into_inner).len(),
		0
	);

	trigger(&database, "DROP TRIGGER refuse_user_delete");

	assert_eq!(
		send(&api, Method::DELETE, "/api/account", body).await,
		StatusCode::NO_CONTENT
	);
	let users: i64 =
		ok(ok(Connection::open(&database))
			.query_row("SELECT count(*) FROM users", [], |row| row.get(0)));
	assert_eq!(users, 0);
	let revoked: Vec<String> = events
		.lock()
		.unwrap_or_else(PoisonError::into_inner)
		.iter()
		.filter_map(|event| event["sessionId"].as_str().map(str::to_owned))
		.collect();
	assert_eq!(revoked, ["s-current", "s-other"]);

	let _ = std::fs::remove_dir_all(&dir);
}
