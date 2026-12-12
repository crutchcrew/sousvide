//! The apps' sessions and the instance document: `pages/api/auth/{register,refresh}.ts`,
//! `pages/api/auth/sessions/**`, `pages/api/instance.ts`, with `server/auth/register.ts`,
//! `register` of `server/auth.ts`, `server/invites.ts` and `server/instance.ts`.

use std::sync::{Mutex, OnceLock};

use http::StatusCode;
use http::header::{self, HeaderValue};
use rusqlite::{OptionalExtension as _, params};
use serde::Serialize;

use crate::api::json::IsoDate;
use crate::api::limits::KeyedCheck;
use crate::api::{Call, HttpError, Reply};
use crate::auth::identity::Credential;
use crate::net::client_addr::{ip_key, ip_key48};

use super::js_value::{Js, JsObject};
use super::session::{self, Client, Keys, Meta, NewSession, Rotated};
use super::signin::{Attempt, attempt_sign_in};
use super::{
	Ctx, PublicUser, UserRow, error, is_email_taken, json_body, no_store, normalize_display_name,
	optional_string, password, password_busy, required_string, user_by_id, user_by_name,
};

/// `SOUSVIDE_REGISTRATION` (`RegistrationMode`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
	Open,
	Invite,
	Closed,
}

/// What `server/config.ts` reads for the instance document and registration. An empty value is
/// unset, except the `SponsorBlock` URL, where empty turns `SponsorBlock` off.
#[expect(clippy::struct_excessive_bools, reason = "the instance's switches")]
struct Settings {
	registration: Mode,
	sponsorblock: bool,
	dislikes: bool,
	aislist: bool,
	docs: bool,
}

fn settings() -> &'static Settings {
	static SETTINGS: OnceLock<Settings> = OnceLock::new();

	SETTINGS.get_or_init(|| {
		let get = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());

		Settings {
			registration: match get("SOUSVIDE_REGISTRATION").as_deref() {
				Some("open") => Mode::Open,
				Some("closed") => Mode::Closed,
				_ => Mode::Invite,
			},
			sponsorblock: std::env::var("SOUSVIDE_SPONSORBLOCK_URL")
				.map_or(true, |url| !url.trim_end_matches('/').is_empty()),
			dislikes: get("SOUSVIDE_YOUTUBE_DISLIKES_ENABLED").as_deref() != Some("false"),
			aislist: get("SOUSVIDE_ENABLE_AISLIST").as_deref() != Some("off"),
			docs: get("SOUSVIDE_PUBLIC_DOCS").as_deref() == Some("true"),
		}
	})
}

/// `registrationState(mode)`: `None` is `first`, an instance without accounts.
fn registration_state(connection: &rusqlite::Connection) -> Result<Option<Mode>, HttpError> {
	let total: i64 = connection.query_row("SELECT count(*) FROM users", [], |row| row.get(0))?;

	Ok((total != 0).then_some(settings().registration))
}

/// `InstanceDocument.features`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[expect(clippy::struct_excessive_bools, reason = "the document's switches")]
struct Features {
	sponsorblock: bool,
	dislikes: bool,
	aislist: bool,
	invidious_api: bool,
	docs: bool,
}

/// `InstanceDocument`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Document {
	version: &'static str,
	access: &'static str,
	registration: &'static str,
	first_account: bool,
	features: Features,
}

/// `GET /api/instance`: what an app reads before it signs in.
pub async fn instance(call: Call) -> Result<Reply, HttpError> {
	let state = call.read(registration_state).await?;
	let config = &call.shared.config;

	let settings = settings();

	Reply::json(&Document {
		version: crate::app_version(),
		access: if config.public_mode {
			"public"
		} else {
			"private"
		},
		registration: match state {
			None | Some(Mode::Open) => "open",
			Some(Mode::Invite) => "invite",
			Some(Mode::Closed) => "closed",
		},
		first_account: state.is_none(),
		features: Features {
			sponsorblock: settings.sponsorblock,
			dislikes: settings.dislikes,
			aislist: settings.aislist,
			invidious_api: config.invidious_api,
			docs: settings.docs,
		},
	})
}

/// `appSessionResponse(session, user, status)`.
fn app_session(
	keys: &Keys,
	user: &UserRow,
	session_id: &str,
	refresh_token: &str,
	expires_at: i64,
	status: StatusCode,
) -> Result<Reply, HttpError> {
	#[derive(Serialize)]
	struct SessionId<'a> {
		id: &'a str,
	}

	#[derive(Serialize)]
	#[serde(rename_all = "camelCase")]
	struct Body<'a> {
		access_token: String,
		token_type: &'static str,
		expires_in: i64,
		refresh_token: &'a str,
		refresh_expires_at: IsoDate,
		session: SessionId<'a>,
		user: PublicUser<'a>,
	}

	Ok(no_store(Reply::json_status(
		status,
		&Body {
			access_token: keys.sign_access(&user.id, session_id, crate::unix_ms()),
			token_type: "Bearer",
			expires_in: session::ACCESS_TTL_SECONDS,
			refresh_token,
			refresh_expires_at: IsoDate(expires_at),
			session: SessionId { id: session_id },
			user: user.public(),
		},
	)?))
}

/// `openAppSession(userId, userAgent, meta)`: its own transaction, as `createSession` runs one.
fn open_app_session(
	call: &Call,
	user_id: &str,
	meta: Meta,
) -> impl Future<Output = Result<NewSession, HttpError>> + Send + 'static {
	let user_id = user_id.to_owned();
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);

	call.transaction(move |tx| session::create_session(tx, &user_id, &meta, at))
}

/// The device fields of a sign-in or registration body, or `None` when arktype would refuse them.
fn meta(call: &Call, body: &JsObject) -> Option<Meta> {
	let client = match body.get("client") {
		Some(Js::String(client)) if client == "ios" || client == "tvos" => Client::parse(client)?,
		_ => return None,
	};

	Some(Meta {
		client,
		device_name: optional_string(body, "deviceName", 64).ok()?,
		app_version: optional_string(body, "appVersion", 32).ok()?,
		user_agent: crate::js::header(call.headers(), "user-agent"),
	})
}

/// `POST /api/auth/sessions`: signs an app in.
pub async fn sign_in(mut call: Call) -> Result<Reply, HttpError> {
	let body = json_body(&mut call, 2048).await?;
	let parsed = body.as_ref().and_then(Js::as_object).and_then(|body| {
		let username = required_string(body, "username")?;
		let plain = required_string(body, "password")?;
		let meta = meta(&call, body)?;

		(!body.contains("__proto__")).then_some((username, plain, meta))
	});

	let Some((username, plain, meta)) = parsed else {
		return Ok(call.forward());
	};

	// `trim().toLowerCase()` are Unicode's beyond ASCII
	if !username.is_ascii() {
		return Ok(call.forward());
	}

	let Some(keys) = session::keys(&call) else {
		return Ok(call.forward());
	};

	let mut username = username.trim().to_ascii_lowercase();
	username.truncate(64);

	let name = username.clone();
	let user = call
		.read(move |connection| Ok(user_by_name(connection, &name)?))
		.await?;

	// Bun also verifies bcrypt
	if user
		.as_ref()
		.is_some_and(|user| !password::verifiable(&user.password_hash))
	{
		return Ok(call.forward());
	}

	let stored = user.as_ref().map(|user| user.password_hash.clone());

	match attempt_sign_in(&Ctx::of(&call), &username, stored, plain).await? {
		Attempt::Limited(retry_after) => {
			Ok(no_store(Reply::from(HttpError::rate_limited(retry_after))))
		}
		Attempt::Busy => Ok(no_store(Reply::from(password_busy()))),
		Attempt::Invalid => Err(error(
			StatusCode::UNAUTHORIZED,
			"INVALID_CREDENTIALS",
			"Wrong username or password",
		)),
		Attempt::Ok => {
			let Some(user) = user else {
				return Err(HttpError::internal("a sign-in passed without an account"));
			};

			let opened = open_app_session(&call, &user.id, meta).await?;

			app_session(
				&keys,
				&user,
				&opened.session_id,
				&opened.refresh_token,
				opened.expires_at,
				StatusCode::CREATED,
			)
		}
	}
}

#[derive(Serialize)]
struct SessionsBody {
	sessions: Vec<Summary>,
}

/// `id, client, deviceName, userAgent, createdAt, lastUsedAt, expiresAt`.
type SessionRow = (
	String,
	String,
	Option<String>,
	Option<String>,
	i64,
	Option<i64>,
	i64,
);

/// One signed-in device.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Summary {
	id: String,
	client: &'static str,
	device_name: Option<String>,
	user_agent: Option<String>,
	created_at: IsoDate,
	last_used_at: Option<IsoDate>,
	expires_at: IsoDate,
	current: bool,
}

/// `GET /api/auth/sessions`: the signed-in devices, newest activity first.
pub async fn list_sessions(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let current = call
		.identity()
		.and_then(|identity| identity.session_id.clone());
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);

	let mut sessions = call
		.read(move |connection| {
			let rows: Vec<SessionRow> =
				connection
					.prepare(
						"SELECT id, client, deviceName, userAgent, createdAt, lastUsedAt, expiresAt FROM sessions WHERE userId = ? AND revokedAt IS NULL AND expiresAt > ?",
					)?
					.query_map(params![user_id, at], |row| {
						Ok((
							row.get(0)?,
							row.get(1)?,
							row.get(2)?,
							row.get(3)?,
							row.get(4)?,
							row.get(5)?,
							row.get(6)?,
						))
					})?
					.collect::<Result<_, _>>()?;

			Ok(rows)
		})
		.await?
		.into_iter()
		.filter_map(|(id, client, device_name, user_agent, created_at, last_used_at, expires_at)| {
			let client = Client::parse(&client)?;
			let last = last_used_at.unwrap_or(created_at);

			(last + client.idle_ms() > at).then(|| {
				(
					last,
					Summary {
						current: current.as_deref() == Some(id.as_str()),
						id,
						client: client.name(),
						device_name,
						user_agent,
						created_at: IsoDate(created_at),
						last_used_at: last_used_at.map(IsoDate),
						expires_at: IsoDate(expires_at),
					},
				)
			})
		})
		.collect::<Vec<_>>();

	// `toSorted` is stable: equal times keep the database's order
	sessions.sort_by_key(|(last, _)| std::cmp::Reverse(*last));

	Ok(no_store(Reply::json(&SessionsBody {
		sessions: sessions.into_iter().map(|(_, summary)| summary).collect(),
	})?))
}

/// `DELETE /api/auth/sessions/<id>`: signs one device out; `current` is the caller's own.
pub async fn delete_session(call: Call) -> Result<Reply, HttpError> {
	let user_id = call.user()?.id.clone();
	let id = call.param("id").unwrap_or_default().to_owned();
	let identity = call.identity().cloned();
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);
	let done = || no_store(Reply::no_content());

	if id == "current" {
		let Some(identity) = identity else {
			return Err(HttpError::unauthenticated());
		};

		// Settled before anything is written: a forward drops the reply and its events
		if matches!(identity.credential, Credential::ApiToken { .. }) {
			return Ok(call.forward());
		}

		let revoked = match identity.session_id.filter(|sid| !sid.is_empty()) {
			Some(sid) => Some(
				call.transaction(move |tx| session::revoke_family(tx, &sid, at))
					.await?,
			),
			None => None,
		};

		let mut reply = done();

		// A bearer request never touches cookies, not even to clear them
		if identity.credential == Credential::Cookie {
			for cookie in session::clear_cookies(call.shared.config.https) {
				reply.headers.append(
					header::SET_COOKIE,
					HeaderValue::from_str(&cookie).map_err(HttpError::internal)?,
				);
			}
		}

		return Ok(revoked.into_iter().fold(reply, Reply::invalidate));
	}

	let revoked = call
		.transaction(move |tx| {
			let found: Option<String> = tx
				.query_row(
					"SELECT id FROM sessions WHERE id = ? AND userId = ? AND revokedAt IS NULL",
					params![id, user_id],
					|row| row.get(0),
				)
				.optional()?;

			found
				.map(|found| session::revoke_family(tx, &found, at))
				.transpose()
		})
		.await?;

	match revoked {
		Some(invalidation) => Ok(done().invalidate(invalidation)),
		// A session that is not the caller's looks the same as one that never existed
		None => Err(error(
			StatusCode::NOT_FOUND,
			"NOT_FOUND",
			"Session not found",
		)),
	}
}

/// `invalidRefreshToken()`: one answer for a token that is unknown, expired, reused or whose user
/// is gone.
fn invalid_refresh_token() -> HttpError {
	error(
		StatusCode::UNAUTHORIZED,
		"INVALID_REFRESH_TOKEN",
		"Sign in again",
	)
}

/// `POST /api/auth/refresh`: the next access and refresh tokens. The body is read before the
/// limit is spent (Bun spends first): a body the engine doesn't take goes to Bun unspent, which
/// spends and answers as before. The `refresh` bucket is Bun's (`limits::SPENDERS`), so either way
/// it is counted once.
pub async fn refresh(mut call: Call) -> Result<Reply, HttpError> {
	let body = json_body(&mut call, 1024).await?;
	let presented = body
		.as_ref()
		.and_then(Js::as_object)
		.filter(|body| !body.contains("__proto__"))
		.and_then(|body| required_string(body, "refreshToken"));

	let Some(presented) = presented else {
		return Ok(call.forward());
	};

	let Some(keys) = session::keys(&call) else {
		return Ok(call.forward());
	};

	let ip = call.client_ip().to_owned();
	let check = KeyedCheck::new(
		format!("ip:{}:refresh", ip_key(&ip)),
		"refresh",
		format!("ip:{}", ip_key48(&ip)),
	);

	match call.spend_keyed("refresh", vec![check]).await {
		Ok(None) => {}
		Ok(Some(retry_after)) => {
			return Ok(no_store(Reply::from(HttpError::rate_limited(retry_after))));
		}
		// Bun may have spent it: handing the request over would count it again
		Err(error) if error.is_busy() => return Ok(no_store(Reply::from(error))),
		// Bun owns the bucket and didn't answer: nothing was spent, so Bun takes the request
		Err(_) => return Ok(call.forward()),
	}

	let rotating = std::sync::Arc::clone(&keys);
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);
	let rotated = call
		.transaction(move |tx| session::rotate(tx, &rotating, &presented, at))
		.await?;

	let (user_id, session_id, expires_at, next) = match rotated {
		Rotated::Invalid => return Err(invalid_refresh_token()),
		// The revocation is committed: Bun's revoked set must hear of it though the answer is a 401
		Rotated::Reuse(invalidation) => {
			return Ok(Reply::from(invalid_refresh_token()).invalidate(invalidation));
		}
		Rotated::Next {
			user_id,
			session_id,
			expires_at,
			refresh_token,
		} => (user_id, session_id, expires_at, refresh_token),
	};

	let user = call
		.read(move |connection| Ok(user_by_id(connection, &user_id)?))
		.await?;

	let (Some(user), Some(next)) = (user, next) else {
		return Err(invalid_refresh_token());
	};

	app_session(&keys, &user, &session_id, &next, expires_at, StatusCode::OK)
}

/// An invitation (`parseInvitation`), for ASCII input without `:` (which can't be a link).
#[derive(Debug, Clone, PartialEq, Eq)]
enum Invitation {
	Legacy(String),
	Short(String),
}

/// `parseInvitation(input)` for ASCII input that can't be a URL.
fn parse_invitation(input: &str) -> Option<Invitation> {
	let value = input.trim();

	if value.is_empty() {
		return None;
	}

	if value.len() == 22
		&& value
			.bytes()
			.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
	{
		return Some(Invitation::Legacy(value.to_owned()));
	}

	let letters: String = value
		.chars()
		.filter(|c| !c.is_ascii_whitespace() && *c != '-' && *c != '\u{b}')
		.collect();

	(letters.len() == 6 && letters.bytes().all(|byte| byte.is_ascii_alphabetic()))
		.then(|| Invitation::Short(letters.to_ascii_uppercase()))
}

/// `inviteHashes(invitation, keys)`.
fn invite_hashes(invitation: &Invitation, keys: &Keys) -> Vec<String> {
	match invitation {
		Invitation::Legacy(token) => vec![session::sha256_hex(token.as_bytes())],
		Invitation::Short(code) => keys
			.invite
			.iter()
			.map(|key| session::hmac_hex(key, code))
			.collect(),
	}
}

fn placeholders(count: usize) -> String {
	vec!["?"; count].join(", ")
}

/// `checkInvitationAttempt(address, invitation)`: one try from the client's buckets, and from the
/// instance's short-code budget for a six-letter code.
async fn check_invitation_attempt(
	ctx: &Ctx,
	invitation: Option<&Invitation>,
) -> Result<Option<u64>, HttpError> {
	static WARNED_AT: Mutex<Option<u64>> = Mutex::new(None);

	let address = ctx.client_ip().to_owned();
	let ip = ip_key(&address);
	let net = ip_key48(&address);
	let mut checks = vec![KeyedCheck::new(
		format!("ip:{ip}:invitation"),
		"invitation",
		format!("ip:{net}"),
	)];

	if net != ip {
		checks.push(KeyedCheck::new(
			format!("ip:{net}:invitation"),
			"invitation48",
			format!("ip:{net}"),
		));
	}

	let retry_after = ctx.spend_keyed("invitation", checks).await?;

	if retry_after.is_some() || !matches!(invitation, Some(Invitation::Short(_))) {
		return Ok(retry_after);
	}

	let budget = KeyedCheck::new(
		"instance:invitation-short-codes",
		"invitationShortCodes",
		"instance",
	);
	let Some(retry_after) = ctx.spend_keyed("invitation", vec![budget]).await? else {
		return Ok(None);
	};

	let now = crate::unix_ms();
	let mut warned = WARNED_AT
		.lock()
		.unwrap_or_else(std::sync::PoisonError::into_inner);

	if warned.is_none_or(|at| now.saturating_sub(at) >= 60_000) {
		*warned = Some(now);
		eprintln!(
			"[limit] invitation short-code budget is used up for {retry_after}s: sign-ups with a six-letter code are paused instance-wide"
		);
	}

	Ok(Some(retry_after))
}

/// A registration the engine answers: the body's fields, ASCII and validated.
struct Registration {
	username: String,
	password: String,
	invitation: String,
	display_name: String,
	meta: Meta,
}

/// The register body (`registerBody`), or `None` for Bun: arktype would refuse it, Unicode rules
/// decide a field, or an email asks for a Gravatar import after the account exists.
fn registration(call: &Call, body: &Js) -> Option<Registration> {
	let body = body.as_object()?;

	if body.contains("__proto__") {
		return None;
	}

	let username = required_string(body, "username")?;
	let password = required_string(body, "password")?;
	let meta = meta(call, body)?;
	let invitation = optional_string(body, "invitation", 64)
		.ok()?
		.unwrap_or_default();
	let display_name = optional_string(body, "displayName", 200)
		.ok()?
		.unwrap_or_default();
	let email = optional_string(body, "email", 320)
		.ok()?
		.unwrap_or_default();

	let ascii = [&username, &password, &invitation, &display_name, &email]
		.iter()
		.all(|text| text.is_ascii());

	if !ascii || invitation.contains(':') || !email.trim().is_empty() {
		return None;
	}

	Some(Registration {
		username,
		password,
		invitation,
		display_name,
		meta,
	})
}

/// `register()`'s refusals.
enum Refused {
	Closed,
	Invalid(&'static str),
	Taken,
	EmailTaken,
}

/// `SIGNUP_ERRORS` for a refused registration.
fn refused(refusal: &Refused) -> HttpError {
	match refusal {
		Refused::Closed => error(
			StatusCode::FORBIDDEN,
			"REGISTRATION_CLOSED",
			"Registration is closed on this instance.",
		),
		Refused::Taken => error(
			StatusCode::CONFLICT,
			"USERNAME_TAKEN",
			"That username is taken.",
		),
		Refused::EmailTaken => error(
			StatusCode::UNPROCESSABLE_ENTITY,
			"INVALID_REGISTRATION",
			"This email is already used by another account. Sign in, or use a different address.",
		),
		Refused::Invalid(message) => HttpError::new(
			StatusCode::UNPROCESSABLE_ENTITY,
			"INVALID_REGISTRATION",
			*message,
		),
	}
}

/// What the checks before the password hash decided.
enum Checked {
	Go {
		username: String,
		display_name: Option<String>,
		hashes: Vec<String>,
	},
	Refused(Refused),
}

/// `register()` up to the hash: the state, the invite, the fields, the policy, the username.
fn check_registration(
	connection: &rusqlite::Connection,
	keys: &Keys,
	input: &Registration,
	at: i64,
) -> Result<Checked, HttpError> {
	let state = registration_state(connection)?;

	if state == Some(Mode::Closed) {
		return Ok(Checked::Refused(Refused::Closed));
	}

	let invalid = |message| Ok(Checked::Refused(Refused::Invalid(message)));
	let invite_invalid = "That code didn’t work. It may be wrong, already used or expired.";
	let mut hashes = Vec::new();

	if state == Some(Mode::Invite) {
		let Some(invitation) = parse_invitation(&input.invitation) else {
			return invalid(invite_invalid);
		};

		hashes = invite_hashes(&invitation, keys);

		if hashes.is_empty() {
			return invalid(invite_invalid);
		}

		let redeemable: Option<String> = connection
			.query_row(
				&format!(
					"SELECT codeHash FROM invites WHERE codeHash IN ({}) AND usedAt IS NULL AND expiresAt > ? LIMIT 1",
					placeholders(hashes.len())
				),
				rusqlite::params_from_iter(
					hashes
						.iter()
						.map(|hash| rusqlite::types::Value::from(hash.clone()))
						.chain([rusqlite::types::Value::from(at)]),
				),
				|row| row.get(0),
			)
			.optional()?;

		if redeemable.is_none() {
			return invalid(invite_invalid);
		}
	}

	let username = input.username.trim().to_ascii_lowercase();
	let valid_username = (3..=30).contains(&username.len())
		&& username.bytes().all(|byte| {
			byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_' || byte == b'.'
		});

	if !valid_username {
		return invalid("Username must be 3–30 letters, numbers, underscores or dots.");
	}

	let display_name = if input.display_name.trim().is_empty() {
		None
	} else {
		match normalize_display_name(&input.display_name) {
			Some(name) => Some(name),
			None => return invalid("Enter a name of 1–50 characters without control characters"),
		}
	};

	if let Some(problem) = password::check(&input.password, &username) {
		return invalid(problem.signup_message());
	}

	if user_by_name(connection, &username)?.is_some() {
		return Ok(Checked::Refused(Refused::Taken));
	}

	Ok(Checked::Go {
		username,
		display_name,
		hashes,
	})
}

/// `POST /api/auth/register`: creates an account and signs the app in with it.
pub async fn register(mut call: Call) -> Result<Reply, HttpError> {
	let body = json_body(&mut call, 4096).await?;
	let Some(input) = body.as_ref().and_then(|body| registration(&call, body)) else {
		return Ok(call.forward());
	};

	let Some(keys) = session::keys(&call) else {
		return Ok(call.forward());
	};

	let ip = call.client_ip().to_owned();
	let check = KeyedCheck::new(
		format!("ip:{}:register", ip_key(&ip)),
		"register",
		format!("ip:{}", ip_key48(&ip)),
	);

	if let Some(retry_after) = call.spend_keyed("register", vec![check]).await? {
		return Ok(no_store(Reply::from(HttpError::rate_limited(retry_after))));
	}

	if call.read(registration_state).await? == Some(Mode::Invite) {
		let invitation = parse_invitation(&input.invitation);

		if let Some(retry_after) =
			check_invitation_attempt(&Ctx::of(&call), invitation.as_ref()).await?
		{
			return Ok(no_store(Reply::from(HttpError::rate_limited(retry_after))));
		}
	}

	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);
	let checking = std::sync::Arc::clone(&keys);
	let registration = std::sync::Arc::new(input);
	let reading = std::sync::Arc::clone(&registration);
	let checked = call
		.read(move |connection| check_registration(connection, &checking, &reading, at))
		.await?;

	let (username, display_name, hashes) = match checked {
		Checked::Refused(refusal) => return Err(refused(&refusal)),
		Checked::Go {
			username,
			display_name,
			hashes,
		} => (username, display_name, hashes),
	};

	let Ok(hash) = password::hash_queued(registration.password.clone()).await else {
		return Ok(no_store(Reply::from(HttpError {
			retry_after: Some(password::BUSY_RETRY_AFTER),
			..error(
				StatusCode::SERVICE_UNAVAILABLE,
				"SERVER_BUSY",
				"The server is busy. Try again in a moment.",
			)
		})));
	};
	let hash = hash.ok_or_else(|| HttpError::internal("cannot hash a password"))?;
	let user_id = new_user_id()?;

	let created = call
		.transaction(move |tx| {
			create_account(
				tx,
				&NewAccount {
					user_id,
					username,
					hash,
					display_name,
					hashes,
				},
			)
		})
		.await?;

	let user = created.map_err(|refusal| refused(&refusal))?;
	let meta = registration.meta.clone();
	let opened = open_app_session(&call, &user.id, meta).await?;

	app_session(
		&keys,
		&user,
		&opened.session_id,
		&opened.refresh_token,
		opened.expires_at,
		StatusCode::CREATED,
	)
}

/// A checked registration, ready to insert.
struct NewAccount {
	user_id: String,
	username: String,
	hash: String,
	display_name: Option<String>,
	hashes: Vec<String>,
}

/// `register()`'s transaction: the first account becomes the admin, a closed instance refuses, the
/// invite is redeemed, and the built-in playlists are made.
fn create_account(
	tx: &rusqlite::Transaction<'_>,
	account: &NewAccount,
) -> Result<Result<UserRow, Refused>, HttpError> {
	let NewAccount {
		user_id,
		username,
		hash,
		display_name,
		hashes,
	} = account;
	let at = i64::try_from(crate::unix_ms()).unwrap_or(i64::MAX);
	let first = registration_state(tx)?.is_none();
	let mode = settings().registration;

	if !first && mode == Mode::Closed {
		return Ok(Err(Refused::Closed));
	}

	let inserted = tx.execute(
		"INSERT INTO users (id, username, passwordHash, displayName, email, avatarUrl, role, preferences, notificationsSeenAt, createdAt, updatedAt, onboarding) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, NULL, ?, ?, NULL)",
		params![
			user_id,
			username,
			hash,
			display_name,
			if first { "admin" } else { "user" },
			super::preferences::DEFAULT_JSON,
			at,
			at
		],
	);

	match inserted {
		Ok(_) => {}
		Err(failure) if is_email_taken(&failure) => return Ok(Err(Refused::EmailTaken)),
		Err(failure) => return Err(failure.into()),
	}

	if !first && mode == Mode::Invite {
		// `redeemInvite` with no hashes redeems nothing
		let redeemed = if hashes.is_empty() {
			0
		} else {
			tx.execute(
			&format!(
				"UPDATE invites SET usedBy = ?, usedAt = ? WHERE codeHash IN ({}) AND usedAt IS NULL AND expiresAt > ?",
				placeholders(hashes.len())
			),
			rusqlite::params_from_iter(
				[
					rusqlite::types::Value::from(user_id.clone()),
					rusqlite::types::Value::from(at),
				]
				.into_iter()
				.chain(hashes.iter().map(|hash| rusqlite::types::Value::from(hash.clone())))
				.chain([rusqlite::types::Value::from(at)]),
			),
		)?
		};

		if redeemed == 0 {
			// Thrown inside the transaction: everything above rolls back
			return Err(HttpError::new(
				StatusCode::UNPROCESSABLE_ENTITY,
				"INVALID_REGISTRATION",
				"That code didn’t work. It may be wrong, already used or expired.",
			));
		}
	}

	for (kind, prefix, title) in [
		("watch_later", "WL", "Watch later"),
		("liked", "LL", "Liked videos"),
		("history", "HL", "History"),
	] {
		tx.execute(
			"INSERT INTO playlists (id, userId, kind, title, description, privacy, videoCount, createdAt, updatedAt) VALUES (?, ?, ?, ?, '', 'private', 0, ?, ?)",
			params![format!("{prefix}{user_id}"), user_id, kind, title, at, at],
		)?;
	}

	Ok(user_by_id(tx, user_id)?.ok_or(Refused::Closed))
}

/// A new account's id: 16 characters of `a-z0-9`, uniformly (nope-id's `customAlphabet`).
fn new_user_id() -> Result<String, HttpError> {
	const ALPHABET: &[u8; 36] = b"abcdefghijklmnopqrstuvwxyz0123456789";
	// The largest multiple of 36 below 256: bytes from it up are drawn again, not folded in
	const LIMIT: u8 = 252;

	let mut id = String::with_capacity(16);

	while id.len() < 16 {
		let mut bytes = [0_u8; 32];
		getrandom::fill(&mut bytes).map_err(HttpError::internal)?;

		for byte in bytes {
			if byte < LIMIT && id.len() < 16 {
				id.push(char::from(ALPHABET[usize::from(byte % 36)]));
			}
		}
	}

	Ok(id)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn invitations_parse_like_the_app() {
		assert_eq!(
			parse_invitation(" abc-def "),
			Some(Invitation::Short(String::from("ABCDEF")))
		);
		assert_eq!(
			parse_invitation("ab cd ef"),
			Some(Invitation::Short(String::from("ABCDEF")))
		);
		assert_eq!(
			parse_invitation("aaaaaaaaaaaaaaaaaaaaa-"),
			Some(Invitation::Legacy(String::from("aaaaaaaaaaaaaaaaaaaaa-")))
		);
		assert_eq!(parse_invitation("abcdefg"), None);
		assert_eq!(parse_invitation("abc1ef"), None);
		assert_eq!(parse_invitation("   "), None);
	}

	#[test]
	fn user_ids_take_the_app_s_shape() {
		let id = new_user_id().unwrap_or_default();
		assert_eq!(id.len(), 16);
		assert!(
			id.bytes()
				.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
		);
	}
}
