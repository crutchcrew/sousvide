//! [`Call`]: what a handler gets, the engine's form of the TS route's context (`request`, `params`,
//! `locals.user`, `clientAddress`), plus the database.

use std::sync::{Arc, Mutex, PoisonError};

use axum::body::Body;
use bytes::Bytes;
use http::HeaderMap;
use http::request::Parts;
use http_body_util::{BodyExt as _, Limited};
use rusqlite::{Connection, Transaction};

use super::error::HttpError;
use super::limits::{KeyedCheck, RouteLimit, SpentInBun};
use super::reply::Reply;
use super::{Keys, Shared};
use crate::auth::identity::Identity;
use crate::auth::media_url::MediaUrls;
use crate::auth::store::UserRecord;
use crate::db::Database;

/// The Bun-owned limit keys spent for one request so far, which a [`Call::forward`] names to Bun.
/// Shared, so a spend running as a future of its own (or in a [`super::areas`] helper) records too.
#[derive(Debug, Clone, Default)]
pub(crate) struct SpentKeys(Arc<Mutex<Vec<String>>>);

impl SpentKeys {
	pub(crate) fn new(keys: Vec<String>) -> Self {
		Self(Arc::new(Mutex::new(keys)))
	}

	pub(crate) fn record(&self, keys: Vec<String>) {
		if !keys.is_empty() {
			self.0
				.lock()
				.unwrap_or_else(PoisonError::into_inner)
				.extend(keys);
		}
	}

	fn take(&self) -> Vec<String> {
		std::mem::take(&mut *self.0.lock().unwrap_or_else(PoisonError::into_inner))
	}
}

/// One request to an engine route, after the middleware's checks passed.
pub struct Call {
	pub(crate) shared: Arc<Shared>,
	pub(crate) keys: Arc<Keys>,
	/// The request line and headers.
	pub parts: Parts,
	pub(crate) body: Body,
	/// The body once [`body_bytes`](Self::body_bytes) read it, so [`forward`](Self::forward) can
	/// still hand it on.
	pub(crate) read_body: Option<Bytes>,
	/// What the route's limit and the handler spent in Bun so far.
	pub(crate) spent: SpentKeys,
	pub(crate) params: Vec<(&'static str, String)>,
	pub(crate) identity: Option<Identity>,
	pub(crate) origin: String,
	pub(crate) client_ip: String,
	pub(crate) now_ms: u64,
}

impl Call {
	/// `locals.user`: the signed-in user, or 401 `UNAUTHENTICATED` (`route.authorized` already
	/// refused anonymous requests, so on such a route this never fails).
	pub fn user(&self) -> Result<&UserRecord, HttpError> {
		self.identity
			.as_ref()
			.map(|identity| &identity.user)
			.ok_or_else(HttpError::unauthenticated)
	}

	/// The signed-in identity, with its session and credential, if any.
	#[must_use]
	pub fn identity(&self) -> Option<&Identity> {
		self.identity.as_ref()
	}

	/// The path parameter `{name}`.
	#[must_use]
	pub fn param(&self, name: &str) -> Option<&str> {
		self.params
			.iter()
			.find(|(key, _)| *key == name)
			.map(|(_, value)| value.as_str())
	}

	/// The raw query string, for [`super::params::query_string`] and friends.
	#[must_use]
	pub fn query(&self) -> Option<&str> {
		self.parts.uri.query()
	}

	/// The request headers.
	#[must_use]
	pub fn headers(&self) -> &HeaderMap {
		&self.parts.headers
	}

	/// `siteOrigin(request)`: the origin links in a response are built on.
	#[must_use]
	pub fn origin(&self) -> &str {
		&self.origin
	}

	/// `clientIp(request, clientAddress)`: the client behind the trusted proxies.
	#[must_use]
	pub fn client_ip(&self) -> &str {
		&self.client_ip
	}

	/// `Date.now()` when the request arrived.
	#[must_use]
	pub fn now_ms(&self) -> u64 {
		self.now_ms
	}

	/// `Math.floor(Date.now() / 1000)`, as the signed URLs take it.
	#[must_use]
	pub fn now_s(&self) -> i64 {
		i64::try_from(self.now_ms / 1000).unwrap_or(i64::MAX)
	}

	/// The Invidious media URL signer (`auxUrl`, `authorThumbnails` …).
	#[must_use]
	pub fn media_urls(&self) -> &MediaUrls {
		&self.keys.urls
	}

	/// The app's database.
	#[must_use]
	pub fn database(&self) -> &Database {
		&self.shared.database
	}

	/// Runs `read` on a read-only connection on the blocking pool. The future doesn't borrow the
	/// call (a request body isn't `Sync`).
	pub fn read<T: Send + 'static>(
		&self,
		read: impl FnOnce(&Connection) -> Result<T, HttpError> + Send + 'static,
	) -> impl Future<Output = Result<T, HttpError>> + Send + 'static {
		let database = self.shared.database.clone();

		async move { database.read(read).await }
	}

	/// Runs one statement (or several in autocommit) on the writer, as drizzle's `.run()` does.
	pub fn write<T: Send + 'static>(
		&self,
		write: impl FnOnce(&mut Connection) -> Result<T, HttpError> + Send + 'static,
	) -> impl Future<Output = Result<T, HttpError>> + Send + 'static {
		let database = self.shared.database.clone();

		async move { database.write(write).await }
	}

	/// Runs `work` in a `BEGIN IMMEDIATE` transaction, as `db.transaction(…, { behavior:
	/// 'immediate' })` does: committed on `Ok`, rolled back on `Err`.
	pub fn transaction<T: Send + 'static>(
		&self,
		work: impl FnOnce(&Transaction<'_>) -> Result<T, HttpError> + Send + 'static,
	) -> impl Future<Output = Result<T, HttpError>> + Send + 'static {
		let database = self.shared.database.clone();

		async move { database.transaction(work).await }
	}

	/// The body, buffered up to `max_bytes` (`readCapped`): 413 `BODY_TOO_LARGE` past it, or when
	/// `Content-Length` says so up front.
	pub async fn body_bytes(&mut self, max_bytes: usize) -> Result<Bytes, HttpError> {
		let declared = crate::js::header(&self.parts.headers, "content-length")
			.map_or(0.0, |length| crate::js::number(&length));

		#[expect(
			clippy::cast_precision_loss,
			reason = "body caps are far below 2^53, as in the app's comparison"
		)]
		if declared > max_bytes as f64 {
			return Err(HttpError::body_too_large());
		}

		if let Some(bytes) = &self.read_body {
			return Ok(bytes.clone());
		}

		let body = std::mem::replace(&mut self.body, Body::empty());
		let bytes = Limited::new(body, max_bytes)
			.collect()
			.await
			.map(http_body_util::Collected::to_bytes)
			.map_err(|_| HttpError::body_too_large())?;

		self.read_body = Some(bytes.clone());
		Ok(bytes)
	}

	/// Hands the request to Bun after all, body included (read or not): for a route whose input
	/// decides that it needs YouTube (`POST /api/playlists` with a `source`, adding a video that
	/// isn't cached). Bun runs its middleware and route again; the Bun-owned keys this request
	/// spent already go with it ([`SpentInBun`]), and Bun's route doesn't spend them a second time.
	#[must_use]
	pub fn forward(self) -> Reply {
		let body = match self.read_body {
			Some(bytes) => Body::from(bytes),
			None => self.body,
		};
		let spent = self.spent.take();
		let mut request = http::Request::from_parts(self.parts, body);

		if !spent.is_empty() {
			request.extensions_mut().insert(SpentInBun(spent));
		}

		Reply::forwarded(request)
	}

	/// `checkLimits` inside a handler (the TS calls it itself rather than declaring the limit):
	/// spends `limit` for this request in whichever process owns its bucket. `Ok(None)`: go
	/// ahead; `Ok(Some(seconds))`: refused, answer as the TS route does (`tooManyRequests`, a
	/// redirect). Fails with a 500 when Bun owns the bucket and can't be reached.
	pub fn spend(
		&self,
		limit: RouteLimit,
	) -> impl Future<Output = Result<Option<u64>, HttpError>> + Send + 'static {
		let shared = Arc::clone(&self.shared);
		let user_id = self
			.identity
			.as_ref()
			.map(|identity| identity.user.id.clone());
		let client_ip = self.client_ip.clone();
		let spent = self.spent.clone();

		async move {
			match shared.spend(&limit, user_id.as_deref(), &client_ip).await {
				super::Spent::Allowed(keys) => {
					spent.record(keys);
					Ok(None)
				}
				super::Spent::Limited(retry_after) => Ok(Some(retry_after)),
				super::Spent::Unavailable => Err(HttpError::internal(format!(
					"cannot spend the {} limit",
					limit.name()
				))),
			}
		}
	}

	/// `checkLimits(...checks)` with keys the handler builds itself ([`KeyedCheck`]), for buckets
	/// whose keys a [`RouteLimit`] can't name (sign-in's per-username keys, the /48 variants, the
	/// invitation short-code budget). `owner` is the bucket's [`super::limits::SPENDERS`] row, which
	/// decides the process that counts it. As [`spend`](Self::spend): `Ok(None)` go ahead,
	/// `Ok(Some(seconds))` refused, 500 when Bun owns it and can't be reached.
	pub fn spend_keyed(
		&self,
		owner: &'static str,
		checks: Vec<KeyedCheck>,
	) -> impl Future<Output = Result<Option<u64>, HttpError>> + Send + 'static {
		let shared = Arc::clone(&self.shared);
		let spent = self.spent.clone();

		async move {
			match shared.spend_keyed(owner, &checks).await {
				super::Spent::Allowed(keys) => {
					spent.record(keys);
					Ok(None)
				}
				super::Spent::Limited(retry_after) => Ok(Some(retry_after)),
				super::Spent::Unavailable => Err(HttpError::internal(format!(
					"cannot spend the {owner} limit"
				))),
			}
		}
	}

	/// Posts `body` (JSON) to Bun's internal endpoint `path` (`/api/engine/…`) with the per-boot
	/// secret, for state that lives in Bun's memory and that a handler must consult or update as
	/// the TS route does (the sign-in backoff). The status and body, or why Bun didn't answer.
	pub fn bun_post(
		&self,
		path: &'static str,
		body: String,
	) -> impl Future<Output = Result<(http::StatusCode, Bytes), String>> + Send + 'static {
		let shared = Arc::clone(&self.shared);

		async move { shared.bun_post(path, body).await }
	}

	/// `parseJson` without the schema: the body as JSON, 400 `INVALID_JSON` when it doesn't parse.
	/// Validate the shape in the handler with the route's own messages (arktype's
	/// `firstValidationMessage`), as 400 `INVALID_BODY`.
	pub async fn json_body(&mut self, max_bytes: usize) -> Result<serde_json::Value, HttpError> {
		let bytes = self.body_bytes(max_bytes).await?;
		// `new TextDecoder().decode`: invalid UTF-8 becomes U+FFFD, one leading BOM is dropped
		let text = String::from_utf8_lossy(&bytes);
		let text = text.strip_prefix('\u{FEFF}').unwrap_or(&text);

		serde_json::from_str(text).map_err(|_| {
			HttpError::new(
				http::StatusCode::BAD_REQUEST,
				"INVALID_JSON",
				"Invalid JSON body",
			)
		})
	}
}
