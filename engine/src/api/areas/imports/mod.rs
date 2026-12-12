//! `api:imports`: importing subscriptions, playlists and watch history (`/api/imports/**`).
//!
//! Ports `pages/api/imports/{[kind],preview,status,_upload,_warm}.ts` and
//! `features/import/server/**`: every parser (Google Takeout ZIP and CSVs, the watch-history JSON,
//! Invidious, `NewPipe` JSON and database ZIP, `FreeTube`, OPML) reads what the TS reads, with the same
//! errors, and the rows are saved with drizzle's statements in the same transactions.
//!
//! **The job is the engine's.** An import runs on its own task: a client that leaves mid-save does
//! not stop it (Bun's neither), the gate (one upload per user, two processing at once across the
//! instance) and the preview's "a newer file replaces this one" live here, and
//! `DELETE /api/imports/status` stops a running save between two transactions (Bun's only stopped
//! the warm-up).
//!
//! **The warm-up is Bun's.** After an import that saved subscriptions, Bun fetches the channels and
//! feeds (YouTube) and its pages read the progress (`import_warmups`, `warmingProgress`). The engine
//! posts the `warm-feeds` event to Bun, which runs `warmAfterImport` and answers with its NDJSON
//! events; the engine streams them to the client after its `result` line, and keeps the latest
//! progress for `GET /api/imports/status`. `DELETE` sends `cancel-warming`.

mod csv;
mod date;
#[cfg(test)]
mod diff;
mod error;
mod formats;
mod json;
mod multipart;
mod rank;
mod store;
mod takeout;
mod text;
mod upload;
mod upload_db;
mod xml;
mod zip;

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::body::Body;
use bytes::Bytes;
use http::header::{self, HeaderMap, HeaderValue};
use http::{Method, StatusCode};
use http_body_util::BodyExt as _;
use rusqlite::OptionalExtension as _;
use serde::Serialize;
use serde_json::value::RawValue;
use tokio::io::AsyncWriteExt as _;
use tokio::sync::{Notify, Semaphore, mpsc, oneshot};
use url::Url;

use self::error::{FormatKind, ImportError};
use self::store::{Holds, MergeMode, Store};
use self::upload::{KindResult, ParsedUpload, PlaylistsResult, Section, Stopped};
use crate::api::invalidate::bun_request;
use crate::api::{Call, HttpError, Invalidation, Reply, Route, Shared};

/// `BODY_LIMITS.multipartOverhead`: multipart framing on top of the files.
const MULTIPART_OVERHEAD: u64 = 64 * 1024;
const MAX_PLAYLIST_FILES: usize = 200;
/// `IMPORT_LIMITS.concurrentHistory`.
const CONCURRENT_UPLOADS: usize = 2;
/// `subscriptions` and `playlists` imports parsing and saving at once across the instance; more
/// wait their turn. Bun has no bound: its gate only covers the uploads saved to disk first.
const CONCURRENT_MULTIPART: usize = 4;
/// `IMPORT_LIMITS.busyRetryAfterSec`.
const BUSY_RETRY_AFTER: u64 = 30;
/// `SUPERSEDE_WAIT_MS`: how long a newer read waits for the one it replaces to let go.
const SUPERSEDE_WAIT: Duration = Duration::from_secs(20);
/// How long the engine waits for Bun to start a warm-up (it writes one row first).
const WARM_START_DEADLINE: Duration = Duration::from_secs(10);
const STARTING: &str = r#"{"phase":"channels","done":0,"total":0}"#;

/// The routes, in the order Astro matches them: the static files before `[kind]`.
#[must_use]
pub fn routes() -> Vec<Route> {
	vec![
		Route::new(
			Method::POST,
			"/api/imports/preview",
			"/api/imports/preview",
			preview,
		)
		.user()
		.no_store(),
		Route::new(
			Method::GET,
			"/api/imports/status",
			"/api/imports/status",
			status,
		)
		.user()
		.no_store(),
		Route::new(
			Method::DELETE,
			"/api/imports/status",
			"/api/imports/status",
			cancel,
		)
		.user()
		.no_store(),
		// `status.ts` has no POST, and Astro doesn't fall through to `[kind]` for it: Bun answers.
		Route::new(
			Method::POST,
			"/api/imports/status",
			"/api/imports/status",
			|call: Call| async move { Ok(call.forward()) },
		),
		Route::new(
			Method::POST,
			"/api/imports/{kind}",
			"/api/imports/[kind]",
			import,
		)
		.user()
		.no_store(),
	]
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
	Subscriptions,
	Playlists,
	History,
	File,
	Takeout,
	Auto,
}

impl Kind {
	fn parse(value: &str) -> Option<Self> {
		match value {
			"subscriptions" => Some(Self::Subscriptions),
			"playlists" => Some(Self::Playlists),
			"history" => Some(Self::History),
			"file" => Some(Self::File),
			"takeout" => Some(Self::Takeout),
			"auto" => Some(Self::Auto),
			_ => None,
		}
	}

	fn name(self) -> &'static str {
		match self {
			Self::Subscriptions => "subscriptions",
			Self::Playlists => "playlists",
			Self::History => "history",
			Self::File => "file",
			Self::Takeout => "takeout",
			Self::Auto => "auto",
		}
	}

	/// `MAX_BODY_SIZE`.
	fn max_body(self) -> u64 {
		match self {
			Self::Subscriptions => zip::FILE_LIMIT + MULTIPART_OVERHEAD,
			Self::Playlists => zip::BATCH_LIMIT + MULTIPART_OVERHEAD,
			_ => zip::HISTORY_LIMIT,
		}
	}
}

/// What a failure means for the library (`Effect`): a read changed nothing; a save may have written
/// part of the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Effect {
	Read,
	Save,
}

/// `fail(status, code, message)`: the error envelope.
fn fail(status: u16, code: &'static str, message: impl Into<String>) -> Reply {
	let status = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);

	Reply::from(HttpError::new(status, code, message.into()))
}

/// `new Response(null, { status: 499 })`: the client cancelled, or a newer file replaced this read.
fn gone() -> Reply {
	let mut reply = Reply::no_content();
	reply.status = StatusCode::from_u16(499).unwrap_or(StatusCode::NO_CONTENT);
	reply
}

/// `failure(cause, kind, effect)`.
fn failure(cause: ImportError, kind: Kind, effect: Effect) -> Reply {
	match cause {
		// `fail(cause.status, cause.code, cause.message)`: the envelope without `Retry-After`.
		ImportError::Http(error) => {
			Reply::from(HttpError::new(error.status, error.code, error.message))
		}
		ImportError::Aborted => gone(),
		ImportError::Format {
			kind: FormatKind::Unrecognized,
			..
		} if kind == Kind::Auto => fail(422, "UNRECOGNIZED_FORMAT", "Data format is not recognized"),
		ImportError::Format { message, .. } => fail(400, "INVALID_TAKEOUT", message),
		ImportError::Internal(message) => {
			eprintln!("[import] {} failed: {message}", kind.name());
			match effect {
				Effect::Read => fail(
					500,
					"IMPORT_FAILED",
					"Reading the file failed. Nothing was added",
				),
				Effect::Save => fail(
					500,
					"IMPORT_FAILED",
					"Import failed. Whatever was saved before the error stays; importing the file again adds the rest",
				),
			}
		}
	}
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
	mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// An `AbortSignal`: raised once, awaited by many.
#[derive(Default)]
struct Flag {
	/// Shared with what reads it off the request's task (an uploaded database's progress handler).
	raised: Arc<AtomicBool>,
	notify: Notify,
}

impl Flag {
	fn raise(&self) {
		self.raised.store(true, Ordering::SeqCst);
		self.notify.notify_waiters();
	}

	fn is_raised(&self) -> bool {
		self.raised.load(Ordering::SeqCst)
	}

	async fn wait(&self) {
		loop {
			let notified = self.notify.notified();
			tokio::pin!(notified);
			notified.as_mut().enable();

			if self.is_raised() {
				return;
			}

			notified.await;
		}
	}
}

/// `Read.released`: settles once this read and every read it replaced let go of the user's gate.
struct Released {
	done: Flag,
	previous: Option<Arc<Released>>,
}

impl Released {
	async fn wait(self: &Arc<Self>) {
		let mut current = Some(Arc::clone(self));

		while let Some(read) = current {
			read.done.wait().await;
			current = read.previous.as_ref().map(Arc::clone);
		}
	}
}

/// The newest read (preview) of a user.
struct Read {
	abort: Arc<Flag>,
	released: Arc<Released>,
}

/// The progress of a warm-up the engine relays: which relay owns it, and its latest event.
struct Warming {
	generation: u64,
	progress: Option<Box<RawValue>>,
}

/// What the import routes share across requests (per process, like Bun's module state).
#[derive(Default)]
struct State {
	/// `historyGate.claimUser`: users with an upload running.
	users: Mutex<HashSet<String>>,
	/// `historyGate.claimSlot`: uploads processing.
	running: AtomicUsize,
	/// `reading`: the newest read of each user.
	reads: Mutex<HashMap<String, Arc<Read>>>,
	/// The cancel of every import running per user, raised by `DELETE /api/imports/status`.
	cancels: Mutex<HashMap<String, Vec<Arc<Flag>>>>,
	/// The warm-ups being relayed, per user.
	warming: Mutex<HashMap<String, Warming>>,
	generation: AtomicU64,
}

static STATE: LazyLock<State> = LazyLock::new(State::default);

/// The turns of [`CONCURRENT_MULTIPART`]: a buffered multipart body is split, parsed and saved
/// holding one, which bounds the memory concurrent requests take past their bodies.
static MULTIPART_TURNS: Semaphore = Semaphore::const_new(CONCURRENT_MULTIPART);

/// Releases a claimed processing slot when dropped.
struct Slot;

impl Slot {
	fn claim() -> Option<Self> {
		STATE
			.running
			.try_update(Ordering::SeqCst, Ordering::SeqCst, |running| {
				(running < CONCURRENT_UPLOADS).then_some(running + 1)
			})
			.ok()
			.map(|_| Self)
	}
}

impl Drop for Slot {
	fn drop(&mut self) {
		STATE.running.fetch_sub(1, Ordering::SeqCst);
	}
}

/// Releases a claimed user when dropped.
struct UserClaim(String);

impl UserClaim {
	fn claim(user_id: &str) -> Option<Self> {
		lock(&STATE.users)
			.insert(user_id.to_owned())
			.then(|| Self(user_id.to_owned()))
	}
}

impl Drop for UserClaim {
	fn drop(&mut self) {
		lock(&STATE.users).remove(&self.0);
	}
}

/// The import's cancel, registered for `DELETE` while the import runs.
struct CancelRegistration {
	user_id: String,
	flag: Arc<Flag>,
}

impl CancelRegistration {
	/// A fresh cancel: one held for the previous import doesn't touch this one (`clearPendingCancel`).
	fn new(user_id: &str) -> Self {
		let flag = Arc::new(Flag::default());
		lock(&STATE.cancels)
			.entry(user_id.to_owned())
			.or_default()
			.push(Arc::clone(&flag));

		Self {
			user_id: user_id.to_owned(),
			flag,
		}
	}
}

impl Drop for CancelRegistration {
	fn drop(&mut self) {
		let mut cancels = lock(&STATE.cancels);

		if let Some(flags) = cancels.get_mut(&self.user_id) {
			flags.retain(|flag| !Arc::ptr_eq(flag, &self.flag));
			if flags.is_empty() {
				cancels.remove(&self.user_id);
			}
		}
	}
}

/// Raises the request's abort when the handler is dropped: the client went away.
struct AbortOnDrop(Arc<Flag>);

impl Drop for AbortOnDrop {
	fn drop(&mut self) {
		self.0.raise();
	}
}

/// One import request, run on its own task.
struct Job {
	shared: Arc<Shared>,
	user_id: String,
	headers: HeaderMap,
	query: Option<String>,
	body: Body,
	/// `AbortSignal.any([request.signal, own.signal])`: the client left, or a newer read replaced
	/// this one.
	abort: Arc<Flag>,
	started_ms: i64,
}

/// Runs `work` on its own task, so a client that leaves doesn't stop it; the handler only waits.
async fn detached<F, Fut>(mut call: Call, work: F) -> Result<Reply, HttpError>
where
	F: FnOnce(Job) -> Fut + Send + 'static,
	Fut: Future<Output = Reply> + Send + 'static,
{
	let user_id = call.user()?.id.clone();
	let abort = Arc::new(Flag::default());
	let job = Job {
		shared: Arc::clone(&call.shared),
		user_id,
		headers: call.parts.headers.clone(),
		query: call.query().map(str::to_owned),
		body: std::mem::replace(&mut call.body, Body::empty()),
		abort: Arc::clone(&abort),
		started_ms: i64::try_from(call.now_ms()).unwrap_or(i64::MAX),
	};
	let (sender, receiver) = oneshot::channel();

	tokio::spawn(async move {
		let _ = sender.send(work(job).await);
	});

	let _abort = AbortOnDrop(abort);

	receiver.await.map_err(HttpError::internal)
}

fn now_ms() -> f64 {
	#[expect(
		clippy::cast_precision_loss,
		reason = "milliseconds since 1970, below 2^53"
	)]
	let now = crate::unix_ms() as f64;
	now
}

fn now_ms_int() -> i64 {
	i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX)
}

/// `POST /api/imports/<kind>`.
async fn import(call: Call) -> Result<Reply, HttpError> {
	call.user()?;

	let Some(kind) = call.param("kind").and_then(Kind::parse) else {
		return Ok(fail(404, "UNKNOWN_IMPORT", "Unknown import type"));
	};

	detached(call, move |job| job.import(kind)).await
}

/// `POST /api/imports/preview`.
async fn preview(call: Call) -> Result<Reply, HttpError> {
	detached(call, |job| async move {
		let database = job.shared.database.clone();
		job.with_upload(Kind::Auto, zip::HISTORY_LIMIT, true, |path, abort| {
			blocking(database, abort, move |_, abort| {
				let file = File::open(&path)?;
				let parsed = upload::parse_upload(&file, &path, &abort.raised, now_ms())?;
				check(&abort.raised)?;
				json(&upload::preview_of(&parsed))
			})
		})
		.await
	})
	.await
}

/// `GET /api/imports/status`: the running warm-up's progress, or `null`.
async fn status(call: Call) -> Result<Reply, HttpError> {
	#[derive(Serialize)]
	struct Status<'a> {
		progress: Option<&'a RawValue>,
	}

	let user_id = call.user()?.id.clone();
	let id = user_id.clone();
	let running = call
		.read(move |connection| {
			connection
				.query_row(
					"select \"startedAt\" from \"import_warmups\" where \"import_warmups\".\"userId\" = ?",
					[&id],
					|_| Ok(()),
				)
				.optional()
				.map_err(HttpError::internal)
		})
		.await?
		.is_some();

	if !running {
		return Reply::json(&Status { progress: None });
	}

	let warming = lock(&STATE.warming);
	let progress = warming
		.get(&user_id)
		.and_then(|warming| warming.progress.as_deref());
	let starting = RawValue::from_string(STARTING.to_owned()).map_err(HttpError::internal)?;

	Reply::json(&Status {
		progress: Some(progress.unwrap_or(&starting)),
	})
}

/// `DELETE /api/imports/status`: stops the running save between two transactions, and the warm-up.
async fn cancel(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();

	if let Some(flags) = lock(&STATE.cancels).get(&user_id) {
		for flag in flags {
			flag.raise();
		}
	}

	Ok(Reply::no_content().invalidate(Invalidation::CancelWarming { user_id }))
}

fn check(abort: &AtomicBool) -> Result<(), ImportError> {
	if abort.load(Ordering::SeqCst) {
		Err(ImportError::Aborted)
	} else {
		Ok(())
	}
}

/// A 200 JSON body.
fn json<T: Serialize>(value: &T) -> Result<Outcome, ImportError> {
	serde_json::to_vec(value)
		.map(Outcome::Json)
		.map_err(ImportError::internal)
}

/// What the blocking part of an import comes to.
enum Outcome {
	Json(Vec<u8>),
	/// A saved result, streamed with the warm-up when `warm`.
	Warm {
		result: Vec<u8>,
		warm: bool,
	},
	Reply(Box<Reply>),
}

/// `selectedSections`: the kinds a confirming `auto` import asks for (`?types=`).
fn selected_sections(query: Option<&str>) -> Option<Vec<Section>> {
	let requested = query
		.and_then(|query| {
			form_urlencoded::parse(query.as_bytes())
				.find(|(key, _)| key == "types")
				.map(|(_, value)| value.into_owned())
		})
		.unwrap_or_default();
	let chosen: Vec<&str> = requested
		.split(',')
		.filter(|value| !value.is_empty())
		.collect();
	let sections: Vec<Section> = chosen
		.iter()
		.filter_map(|value| Section::parse(value))
		.collect();

	if chosen.is_empty() || sections.len() != chosen.len() {
		return None;
	}

	let mut unique = Vec::new();
	for section in sections {
		if !unique.contains(&section) {
			unique.push(section);
		}
	}

	Some(unique)
}

impl Job {
	async fn import(self, kind: Kind) -> Reply {
		let registration = CancelRegistration::new(&self.user_id);
		let cancel = Arc::clone(&registration.flag);

		let reply = match kind {
			Kind::Subscriptions | Kind::Playlists => self.multipart(kind, cancel).await,
			_ => self.upload(kind, cancel).await,
		};

		drop(registration);
		reply
	}

	/// The body, at most `max` bytes whatever Content-Length claims (`limitBody`).
	async fn read_body(&mut self, max: u64) -> Result<Vec<u8>, ImportError> {
		check_declared(&self.headers, max)?;
		let mut body = Vec::new();

		while let Some(frame) = self.body.frame().await {
			let frame = frame.map_err(ImportError::internal)?;
			if let Ok(data) = frame.into_data() {
				body.extend_from_slice(&data);
				if body.len() as u64 > max {
					return Err(ImportError::Http(HttpError::body_too_large()));
				}
			}
		}

		Ok(body)
	}

	/// `saveBodyLimited`: the body streamed to `path`, at most `max` bytes.
	async fn save_body(&mut self, max: u64, path: &Path) -> Result<(), ImportError> {
		check_declared(&self.headers, max)?;
		let mut file = tokio::fs::OpenOptions::new()
			.write(true)
			.create_new(true)
			.mode(0o600)
			.open(path)
			.await?;
		let mut total = 0_u64;

		while let Some(frame) = self.body.frame().await {
			let frame = frame.map_err(ImportError::internal)?;
			if let Ok(data) = frame.into_data() {
				total += data.len() as u64;
				if total > max {
					return Err(ImportError::Http(HttpError::body_too_large()));
				}
				file.write_all(&data).await?;
			}
		}

		file.flush().await?;
		Ok(())
	}

	/// `subscriptions` and `playlists`: multipart `files`.
	async fn multipart(mut self, kind: Kind, cancel: Arc<Flag>) -> Reply {
		let body = match self.read_body(kind.max_body()).await {
			Ok(body) => body,
			Err(ImportError::Http(error)) => {
				return failure(ImportError::Http(error), kind, Effect::Save);
			}
			Err(_) => return fail(400, "INVALID_UPLOAD", "Invalid upload"),
		};
		// Waiting changes nothing the client sees but when the answer comes, as Bun answers.
		let Ok(turn) = MULTIPART_TURNS.acquire().await else {
			return failure(
				ImportError::internal("the multipart gate closed"),
				kind,
				Effect::Save,
			);
		};
		let content_type = crate::js::header(&self.headers, "content-type").unwrap_or_default();
		let Ok(files) = multipart::files(&content_type, &body) else {
			return fail(400, "INVALID_UPLOAD", "Invalid upload");
		};
		drop(body);

		if files.is_empty() {
			return fail(400, "NO_FILES", "Choose a file to import");
		}
		if kind != Kind::Playlists && files.len() > 1 {
			return fail(400, "TOO_MANY_FILES", "Import one file at a time");
		}
		if files.len() > MAX_PLAYLIST_FILES {
			return fail(
				400,
				"TOO_MANY_FILES",
				format!("Too many files (max {MAX_PLAYLIST_FILES})"),
			);
		}
		if let Some(oversized) = files
			.iter()
			.find(|file| file.bytes.len() as u64 > zip::FILE_LIMIT)
		{
			return fail(
				413,
				"FILE_TOO_LARGE",
				format!(
					"“{}” is too large for a {} import",
					oversized.name.as_deref().unwrap_or("undefined"),
					kind.name()
				),
			);
		}
		if files
			.iter()
			.map(|file| file.bytes.len() as u64)
			.sum::<u64>()
			> zip::BATCH_LIMIT
		{
			return fail(
				413,
				"BODY_TOO_LARGE",
				"Import files are too large for one batch",
			);
		}

		let user_id = self.user_id.clone();
		let abort = Arc::clone(&self.abort);
		let outcome = blocking(
			self.shared.database.clone(),
			abort,
			move |database, abort| {
				let mut store = Store {
					database,
					cancel: &cancel.raised,
					now_ms: now_ms_int(),
					holds: Holds::default(),
				};

				let outcome = if kind == Kind::Subscriptions {
					let parsed = takeout::parse_subscriptions(&text::decode(&files[0].bytes))?;
					check(&abort.raised)?;
					let counts = store.subscriptions(&user_id, &parsed.items)?;
					let result = KindResult {
						added: counts.added,
						existing: counts.existing,
						skipped: i64::try_from(parsed.skipped).unwrap_or(i64::MAX),
						errors: Vec::new(),
						stopped: Stopped::of(counts.unsaved),
					};
					// No warm-up once the user cancelled: Bun starts it cancelled.
					Outcome::Warm {
						result: serde_json::to_vec(&result).map_err(ImportError::internal)?,
						warm: !abort.is_raised() && !cancel.is_raised(),
					}
				} else {
					playlists_upload(&mut store, &user_id, &files, &abort)?
				};

				log_holds(kind, &store.holds);
				Ok(outcome)
			},
		)
		.await;
		drop(turn);

		self.finish(kind, Effect::Save, outcome).await
	}

	/// `history`, `file`, `takeout` and `auto`: the file as the raw body, saved to disk first.
	async fn upload(self, kind: Kind, cancel: Arc<Flag>) -> Reply {
		let selected = if kind == Kind::Auto {
			match selected_sections(self.query.as_deref()) {
				Some(selected) => Some(selected),
				None => {
					return fail(
						400,
						"NO_TYPES_SELECTED",
						"Select at least one kind of data to import",
					);
				}
			}
		} else {
			None
		};

		let user_id = self.user_id.clone();
		let database = self.shared.database.clone();
		self.with_upload(kind, zip::HISTORY_LIMIT, false, move |path, abort| {
			blocking(database, abort, move |database, abort| {
				let mut store = Store {
					database,
					cancel: &cancel.raised,
					now_ms: now_ms_int(),
					holds: Holds::default(),
				};
				let outcome = upload_kind(
					&mut store,
					&user_id,
					kind,
					selected.as_deref(),
					&path,
					&abort,
				);
				log_holds(kind, &store.holds);
				outcome
			})
		})
		.await
	}

	/// `withUpload`: the gate, the preview's replacement, the temporary file.
	async fn with_upload<F, Fut>(mut self, kind: Kind, max: u64, reads: bool, handle: F) -> Reply
	where
		F: FnOnce(PathBuf, Arc<Flag>) -> Fut,
		Fut: Future<Output = Result<Outcome, ImportError>>,
	{
		let previous = if reads {
			lock(&STATE.reads).get(&self.user_id).cloned()
		} else {
			None
		};
		let released = Arc::new(Released {
			done: Flag::default(),
			previous: previous.as_ref().map(|read| Arc::clone(&read.released)),
		});
		let mine = Arc::new(Read {
			abort: Arc::clone(&self.abort),
			released: Arc::clone(&released),
		});

		if reads {
			if let Some(previous) = &previous {
				previous.abort.raise();
			}
			lock(&STATE.reads).insert(self.user_id.clone(), Arc::clone(&mine));
		}

		let reply = async {
			if let Some(previous) = &previous {
				tokio::select! {
					() = previous.released.wait() => {}
					() = tokio::time::sleep(SUPERSEDE_WAIT) => {}
					() = self.abort.wait() => {}
				}

				if self.abort.is_raised() {
					return gone();
				}
			}

			self.claim_and_handle(kind, max, reads, handle).await
		}
		.await;

		released.done.raise();

		if reads {
			let user_id = self.user_id.clone();
			tokio::spawn(async move {
				mine.released.wait().await;
				let mut reads = lock(&STATE.reads);
				if reads
					.get(&user_id)
					.is_some_and(|read| Arc::ptr_eq(read, &mine))
				{
					reads.remove(&user_id);
				}
			});
		}

		reply
	}

	async fn claim_and_handle<F, Fut>(
		&mut self,
		kind: Kind,
		max: u64,
		reads: bool,
		handle: F,
	) -> Reply
	where
		F: FnOnce(PathBuf, Arc<Flag>) -> Fut,
		Fut: Future<Output = Result<Outcome, ImportError>>,
	{
		let effect = if reads { Effect::Read } else { Effect::Save };
		let Some(_user) = UserClaim::claim(&self.user_id) else {
			return fail(
				409,
				"IMPORT_IN_PROGRESS",
				"A history import is already running. Wait for it to finish",
			);
		};
		let path = std::env::temp_dir().join(format!("sousvide-import-{}.json", uuid()));

		let reply = async {
			if let Err(error) = self.save_body(max, &path).await {
				return failure(error, kind, effect);
			}

			let Some(_slot) = Slot::claim() else {
				return Reply::from(HttpError {
					retry_after: Some(BUSY_RETRY_AFTER),
					..HttpError::new(
						StatusCode::SERVICE_UNAVAILABLE,
						"IMPORT_BUSY",
						"Too many history imports are running. Try again shortly",
					)
				});
			};

			let outcome = handle(path.clone(), Arc::clone(&self.abort)).await;
			self.finish(kind, effect, outcome).await
		}
		.await;

		let _ = tokio::fs::remove_file(&path).await;
		reply
	}

	/// The reply of a finished import: its JSON, or the saved result streamed with the warm-up.
	async fn finish(
		&mut self,
		kind: Kind,
		effect: Effect,
		outcome: Result<Outcome, ImportError>,
	) -> Reply {
		match outcome {
			Ok(Outcome::Json(body)) => json_reply(body),
			Ok(Outcome::Reply(reply)) => *reply,
			Ok(Outcome::Warm { result, warm }) => self.warming_response(result, warm).await,
			Err(error) => failure(error, kind, effect),
		}
	}

	/// `warmingResponse`: the saved result, then the warm-up's progress, then `ready`, as NDJSON.
	async fn warming_response(&mut self, result: Vec<u8>, warm: bool) -> Reply {
		let (sender, receiver) = mpsc::unbounded_channel::<Bytes>();
		let mut first = Vec::with_capacity(result.len() + 32);
		first.extend_from_slice(br#"{"type":"result","result":"#);
		first.extend_from_slice(&result);
		first.extend_from_slice(b"}\n");
		let _ = sender.send(Bytes::from(first));

		if warm {
			self.start_warm(sender).await;
		} else {
			let _ = sender.send(Bytes::from_static(READY));
		}

		let body = Body::from_stream(futures_util::stream::unfold(
			receiver,
			|mut receiver| async {
				receiver
					.recv()
					.await
					.map(|line| (Ok::<_, std::io::Error>(line), receiver))
			},
		));
		let mut headers = HeaderMap::new();
		headers.insert(
			header::CONTENT_TYPE,
			HeaderValue::from_static("application/x-ndjson"),
		);
		headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));

		Reply::stream(StatusCode::OK, headers, body)
	}

	/// Asks Bun to warm the feeds (`warm-feeds`) and relays its events to `sender` on a task of its
	/// own, which reads them to the end whether or not the client stays.
	async fn start_warm(&mut self, sender: mpsc::UnboundedSender<Bytes>) {
		let generation = STATE.generation.fetch_add(1, Ordering::SeqCst);
		lock(&STATE.warming).insert(
			self.user_id.clone(),
			Warming {
				generation,
				progress: None,
			},
		);

		let response = tokio::time::timeout(WARM_START_DEADLINE, self.post_warm()).await;
		let user_id = self.user_id.clone();

		let mut body = match response {
			Ok(Ok(response)) if response.status() == StatusCode::OK => response.into_body(),
			Ok(Ok(response)) => {
				eprintln!(
					"[import] the web process refused to warm the feeds: {}",
					response.status()
				);
				forget_warming(&user_id, generation);
				let _ = sender.send(Bytes::from_static(READY));
				return;
			}
			Ok(Err(error)) => {
				eprintln!("[import] cannot ask the web process to warm the feeds: {error}");
				forget_warming(&user_id, generation);
				let _ = sender.send(Bytes::from_static(READY));
				return;
			}
			Err(_) => {
				eprintln!("[import] the web process did not start warming the feeds in time");
				forget_warming(&user_id, generation);
				let _ = sender.send(Bytes::from_static(READY));
				return;
			}
		};

		tokio::spawn(async move {
			let mut pending: Vec<u8> = Vec::new();
			let mut ready = false;

			while let Some(frame) = body.frame().await {
				let Ok(frame) = frame else { break };
				let Ok(data) = frame.into_data() else {
					continue;
				};
				pending.extend_from_slice(&data);

				while let Some(end) = pending.iter().position(|&b| b == b'\n') {
					let line: Vec<u8> = pending.drain(..=end).collect();
					match relay_line(&user_id, generation, &line) {
						Relay::Started => continue,
						Relay::Ready => ready = true,
						Relay::Line => {}
					}
					let _ = sender.send(Bytes::from(line));
				}
			}

			if !ready {
				let _ = sender.send(Bytes::from_static(READY));
			}
			forget_warming(&user_id, generation);
		});
	}

	async fn post_warm(&mut self) -> Result<http::Response<hyper::body::Incoming>, String> {
		let bun = &self.shared.bun;
		let url = Url::parse(&format!(
			"http://127.0.0.1:{}/api/engine/invalidate",
			bun.child.port
		))
		.map_err(|error| error.to_string())?;
		let mut headers = HeaderMap::new();
		headers.insert(
			"x-sousvide-engine",
			HeaderValue::from_str(&bun.child.secret).map_err(|error| error.to_string())?,
		);
		headers.insert("x-sousvide-probe", HeaderValue::from_static("1"));
		headers.insert("sec-fetch-site", HeaderValue::from_static("same-origin"));
		headers.insert(
			header::CONTENT_TYPE,
			HeaderValue::from_static("application/json"),
		);
		let body = bun_request(&[Invalidation::WarmFeeds {
			user_id: self.user_id.clone(),
			since: self.started_ms,
		}]);

		bun.client
			.send(Method::POST, &url, headers, Bytes::from(body))
			.await
			.map_err(|error| format!("{error:?}"))
	}
}

/// Runs `work` on the blocking pool with the database and the abort.
async fn blocking<F>(
	database: crate::db::Database,
	abort: Arc<Flag>,
	work: F,
) -> Result<Outcome, ImportError>
where
	F: FnOnce(&crate::db::Database, Arc<Flag>) -> Result<Outcome, ImportError> + Send + 'static,
{
	tokio::task::spawn_blocking(move || work(&database, abort))
		.await
		.map_err(ImportError::internal)?
}

const READY: &[u8] = b"{\"type\":\"ready\"}\n";

/// What a line of Bun's warm-up answer is to the relay.
enum Relay {
	/// `started`: Bun's own, the warm-up's row is written; not the client's.
	Started,
	/// `ready`: the warm-up is over.
	Ready,
	Line,
}

/// Keeps a relayed `progress` line for `GET /api/imports/status`.
fn relay_line(user_id: &str, generation: u64, line: &[u8]) -> Relay {
	#[derive(serde::Deserialize)]
	struct Event {
		#[serde(rename = "type")]
		kind: String,
		progress: Option<Box<RawValue>>,
	}

	let Ok(event) = serde_json::from_slice::<Event>(line) else {
		return Relay::Line;
	};

	if event.kind == "progress"
		&& let Some(warming) = lock(&STATE.warming).get_mut(user_id)
		&& warming.generation == generation
	{
		warming.progress = event.progress;
	}

	match event.kind.as_str() {
		"started" => Relay::Started,
		"ready" => Relay::Ready,
		_ => Relay::Line,
	}
}

fn forget_warming(user_id: &str, generation: u64) {
	let mut warming = lock(&STATE.warming);

	if warming
		.get(user_id)
		.is_some_and(|warming| warming.generation == generation)
	{
		warming.remove(user_id);
	}
}

fn json_reply(body: Vec<u8>) -> Reply {
	let mut reply = Reply::no_content();
	reply.status = StatusCode::OK;
	reply.headers.insert(
		header::CONTENT_TYPE,
		HeaderValue::from_static(crate::api::error::JSON_CONTENT_TYPE),
	);
	reply.body = Some(Bytes::from(body));
	reply
}

/// `limitBody`'s first check: a declared length over the cap fails at once.
fn check_declared(headers: &HeaderMap, max: u64) -> Result<(), ImportError> {
	let declared = crate::js::header(headers, "content-length")
		.map_or(0.0, |length| crate::js::number(&length));

	#[expect(clippy::cast_precision_loss, reason = "body caps are far below 2^53")]
	if declared > max as f64 {
		return Err(ImportError::Http(HttpError::body_too_large()));
	}

	Ok(())
}

fn uuid() -> String {
	let mut bytes = [0_u8; 16];
	let _ = getrandom::fill(&mut bytes);
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	let hex = hex(&bytes);
	format!(
		"{}-{}-{}-{}-{}",
		&hex[..8],
		&hex[8..12],
		&hex[12..16],
		&hex[16..20],
		&hex[20..]
	)
}

/// Lower-case hexadecimal.
fn hex(bytes: &[u8]) -> String {
	use std::fmt::Write as _;

	bytes.iter().fold(String::new(), |mut out, byte| {
		let _ = write!(out, "{byte:02x}");
		out
	})
}

fn log_holds(kind: Kind, holds: &Holds) {
	if holds.transactions > 0 {
		eprintln!(
			"[import] {} saved in {} transactions; the longest held the write lock {:.1} ms",
			kind.name(),
			holds.transactions,
			holds.longest.as_secs_f64() * 1000.0
		);
	}
}

/// The `playlists` kind: each file parsed on its own, a file that can't be read reported beside
/// the rest.
fn playlists_upload(
	store: &mut Store<'_>,
	user_id: &str,
	files: &[multipart::FilePart],
	abort: &Flag,
) -> Result<Outcome, ImportError> {
	let mut playlists = Vec::new();
	let mut errors = Vec::new();
	let mut skipped = 0;

	for file in files {
		let name = file.name.as_deref().unwrap_or("undefined");

		match takeout::parse_playlist(name, &text::decode(&file.bytes), now_ms()) {
			// `playlistTitle(undefined)` throws a `TypeError` in the TS: the import fails.
			Ok(Some(_)) if file.name.is_none() => {
				return Err(ImportError::internal("a playlist file without a name"));
			}
			Ok(Some((playlist, count))) => {
				playlists.push(playlist);
				skipped += count;
			}
			Ok(None) => errors.push(format!(
				"“{name}” is the playlist index; upload the “… videos” files"
			)),
			Err(ImportError::Format { message, .. }) => errors.push(message),
			Err(error) => return Err(error),
		}
	}

	if playlists.is_empty() {
		return Ok(Outcome::Reply(Box::new(fail(
			400,
			"INVALID_TAKEOUT",
			errors.join("\n"),
		))));
	}

	check(&abort.raised)?;
	let counts = store.playlists(user_id, &playlists)?;

	json(&PlaylistsResult {
		playlists: counts.playlists,
		added: counts.added,
		existing: counts.existing,
		skipped: i64::try_from(skipped).unwrap_or(i64::MAX),
		errors,
		stopped: Stopped::of(counts.unsaved),
	})
}

/// The handler of `history`, `file`, `takeout` and `auto` once the upload is on disk.
fn upload_kind(
	store: &mut Store<'_>,
	user_id: &str,
	kind: Kind,
	selected: Option<&[Section]>,
	path: &Path,
	abort: &Flag,
) -> Result<Outcome, ImportError> {
	let file = File::open(path)?;
	// No warm-up once the user cancelled: Bun starts it cancelled.
	let warm = |result: &upload::ImportResult, cancelled: bool| -> Result<Outcome, ImportError> {
		Ok(Outcome::Warm {
			result: serde_json::to_vec(result).map_err(ImportError::internal)?,
			warm: !abort.is_raised() && !cancelled && result.subscriptions_saved() > 0,
		})
	};

	match kind {
		Kind::Auto => {
			let selected = selected.unwrap_or(&Section::ALL);
			let parsed = upload::parse_upload(&file, path, &abort.raised, now_ms())?;
			let found = upload::sections_found(&parsed);

			if let Some(missing) = selected.iter().find(|section| !found.contains(section)) {
				return Ok(Outcome::Reply(Box::new(fail(
					400,
					"TYPE_NOT_IN_FILE",
					format!("This file has no {} to import", missing.name()),
				))));
			}

			check(&abort.raised)?;
			let errors = parsed.errors.clone();
			let result = upload::import_parsed(store, user_id, &parsed, selected, errors)?;
			warm(&result, store.cancel.load(Ordering::SeqCst))
		}
		Kind::File => {
			let bytes = std::fs::read(path)?;
			let parsed = ParsedUpload {
				export: formats::parse_export(&bytes, now_ms(), &abort.raised)?,
				errors: Vec::new(),
			};
			drop(bytes);
			check(&abort.raised)?;
			let result = upload::import_parsed(store, user_id, &parsed, &Section::ALL, Vec::new())?;
			warm(&result, store.cancel.load(Ordering::SeqCst))
		}
		Kind::Takeout => {
			let parsed = upload::parse_takeout(&file, &abort.raised, now_ms())?;
			check(&abort.raised)?;
			let errors = parsed.errors.clone();
			let result = upload::import_parsed(store, user_id, &parsed, &Section::ALL, errors)?;
			warm(&result, store.cancel.load(Ordering::SeqCst))
		}
		_ => {
			let mut chunks = zip::FileChunks {
				file: &file,
				position: 0,
			};
			let parsed = takeout::parse_watch_history(&mut chunks, &abort.raised)?;
			check(&abort.raised)?;
			let counts = store.history(user_id, &parsed.items, MergeMode::Latest)?;

			json(&KindResult {
				added: counts.added,
				existing: counts.existing,
				skipped: i64::try_from(parsed.skipped).unwrap_or(i64::MAX) + counts.capped,
				errors: Vec::new(),
				stopped: Stopped::of(counts.unsaved),
			})
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn reads_the_chosen_sections() {
		assert_eq!(
			selected_sections(Some("types=history,subscriptions,history")),
			Some(vec![Section::History, Section::Subscriptions])
		);
		assert_eq!(
			selected_sections(Some("types=,history,")),
			Some(vec![Section::History])
		);
		assert_eq!(selected_sections(Some("types=")), None);
		assert_eq!(selected_sections(Some("types=history,bogus")), None);
		assert_eq!(selected_sections(None), None);
	}

	#[test]
	fn gates_one_upload_per_user_and_two_at_once() {
		let user = format!("gate-{}", uuid());
		let first = UserClaim::claim(&user);
		assert!(first.is_some());
		assert!(UserClaim::claim(&user).is_none());
		drop(first);
		assert!(UserClaim::claim(&user).is_some());

		// Other tests may hold slots; take what is left, then one more must fail.
		let mut held = Vec::new();
		while let Some(slot) = Slot::claim() {
			held.push(slot);
		}
		assert!(held.len() <= CONCURRENT_UPLOADS);
		assert!(Slot::claim().is_none());
		held.pop();
		assert!(Slot::claim().is_some());
	}

	#[test]
	fn cancels_only_the_imports_running_now() {
		let user = format!("cancel-{}", uuid());
		let running = CancelRegistration::new(&user);
		let flag = Arc::clone(&running.flag);

		for flag in lock(&STATE.cancels).get(&user).into_iter().flatten() {
			flag.raise();
		}
		assert!(flag.is_raised());
		drop(running);
		assert!(!lock(&STATE.cancels).contains_key(&user));
		assert!(!CancelRegistration::new(&user).flag.is_raised());
	}

	#[tokio::test]
	async fn a_read_waits_for_every_read_it_replaces() {
		let oldest = Arc::new(Released {
			done: Flag::default(),
			previous: None,
		});
		let older = Arc::new(Released {
			done: Flag::default(),
			previous: Some(Arc::clone(&oldest)),
		});
		older.done.raise();

		let waiting = tokio::spawn({
			let older = Arc::clone(&older);
			async move { older.wait().await }
		});
		tokio::time::sleep(Duration::from_millis(20)).await;
		assert!(!waiting.is_finished());

		oldest.done.raise();
		tokio::time::timeout(Duration::from_secs(1), waiting)
			.await
			.map_err(|_| "still waiting")
			.and_then(|joined| joined.map_err(|_| "panicked"))
			.unwrap_or_else(|error| panic!("{error}"));
	}

	#[test]
	fn keeps_the_latest_progress_of_its_own_warm_up() {
		let user = format!("warm-{}", uuid());
		lock(&STATE.warming).insert(
			user.clone(),
			Warming {
				generation: 7,
				progress: None,
			},
		);

		let progress = br#"{"type":"progress","progress":{"phase":"feed"}}"#;
		assert!(matches!(relay_line(&user, 6, progress), Relay::Line));
		assert!(lock(&STATE.warming)[&user].progress.is_none());
		assert!(matches!(relay_line(&user, 7, progress), Relay::Line));
		assert_eq!(
			lock(&STATE.warming)[&user]
				.progress
				.as_deref()
				.map(RawValue::get),
			Some(r#"{"phase":"feed"}"#)
		);
		assert!(matches!(
			relay_line(&user, 7, br#"{"type":"started"}"#),
			Relay::Started
		));
		assert!(matches!(
			relay_line(&user, 7, br#"{"type":"ready"}"#),
			Relay::Ready
		));
		assert!(matches!(relay_line(&user, 7, b"not json"), Relay::Line));

		forget_warming(&user, 6);
		assert!(lock(&STATE.warming).contains_key(&user));
		forget_warming(&user, 7);
		assert!(!lock(&STATE.warming).contains_key(&user));
	}

	#[test]
	fn maps_failures_as_the_ts_does() {
		let status = |cause, kind, effect| failure(cause, kind, effect).status.as_u16();
		let unrecognized = || ImportError::Format {
			kind: FormatKind::Unrecognized,
			message: "no".to_owned(),
		};

		assert_eq!(status(unrecognized(), Kind::Auto, Effect::Read), 422);
		assert_eq!(status(unrecognized(), Kind::File, Effect::Save), 400);
		assert_eq!(status(ImportError::Aborted, Kind::Auto, Effect::Read), 499);
		assert_eq!(
			status(ImportError::internal("x"), Kind::History, Effect::Save),
			500
		);
		assert_eq!(
			status(
				ImportError::Http(HttpError::body_too_large()),
				Kind::Takeout,
				Effect::Save
			),
			413
		);
		let busy = failure(
			ImportError::Http(HttpError {
				retry_after: Some(30),
				..HttpError::body_too_large()
			}),
			Kind::Auto,
			Effect::Read,
		);
		assert!(busy.headers.get(header::RETRY_AFTER).is_none());
	}
}
