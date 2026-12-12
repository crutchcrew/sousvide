//! Playback tickets, ported from `server/auth/tickets.ts` and `lib/ticket.ts`.
//!
//! A ticket lets an anonymous visitor on a public instance use `/player/*` after loading a watch
//! page. It reads `<iat>.<exp>.<videoId>.<signature>`, the signature being HMAC-SHA-256 (base64url)
//! over `v1|<videoId>|<iat>|<exp>|<clientKey>` with a key derived from each auth secret
//! (`"sousvide ticket v1"`), so a ticket only works from the network it was issued to. The client
//! sends it in the [`TICKET_HEADER`] header, never in the URL.
//!
//! Bun mints tickets (the watch page) and the engine verifies them (the media proxy), so the client
//! key both compute must be the same string: see [`net::client_addr`](crate::net::client_addr).

use super::crypto;
use super::secrets::{AuthSecrets, derive_key};
use crate::js;

/// The request header that carries a playback ticket.
pub const TICKET_HEADER: &str = "x-sousvide-ticket";

/// How long a ticket stays valid after it is issued or renewed.
pub const TICKET_TTL_SECONDS: u64 = 15 * 60;

/// Renewals chain from the first ticket's issue time and stop this long after it.
pub const TICKET_MAX_LIFETIME_SECONDS: u64 = 6 * 60 * 60;

const HKDF_INFO: &str = "sousvide ticket v1";

/// Signs, verifies and renews tickets with every configured secret (the first one signs).
pub struct Tickets {
	keys: Vec<[u8; 32]>,
}

impl std::fmt::Debug for Tickets {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("Tickets")
			.field("keys", &self.keys.len())
			.finish()
	}
}

struct Parsed<'a> {
	iat: u64,
	exp: u64,
	video_id: &'a str,
	signature: &'a str,
}

fn is_id_char(byte: u8) -> bool {
	byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-'
}

/// `TICKET_FORMAT`: `^(\d{1,12})\.(\d{1,12})\.([A-Za-z0-9_-]{11})\.([A-Za-z0-9_-]{43})$`.
fn parse(ticket: &str) -> Option<Parsed<'_>> {
	let mut fields = ticket.split('.');
	let (Some(iat), Some(exp), Some(video_id), Some(signature), None) = (
		fields.next(),
		fields.next(),
		fields.next(),
		fields.next(),
		fields.next(),
	) else {
		return None;
	};

	let number = |field: &str| {
		(1..=12).contains(&field.len()) && field.bytes().all(|byte| byte.is_ascii_digit())
	};

	if !number(iat)
		|| !number(exp)
		|| video_id.len() != 11
		|| !video_id.bytes().all(is_id_char)
		|| signature.len() != 43
		|| !signature.bytes().all(is_id_char)
	{
		return None;
	}

	Some(Parsed {
		iat: iat.parse().ok()?,
		exp: exp.parse().ok()?,
		video_id,
		signature,
	})
}

fn seconds(now_ms: u64) -> u64 {
	now_ms / 1000
}

impl Tickets {
	#[must_use]
	pub fn new(secrets: &AuthSecrets) -> Self {
		Self {
			keys: secrets
				.all()
				.iter()
				.map(|secret| derive_key(secret, HKDF_INFO))
				.collect(),
		}
	}

	fn sign_with(key: &[u8; 32], video_id: &str, iat: u64, exp: u64, client_key: &str) -> String {
		let input = format!("v1|{video_id}|{iat}|{exp}|{client_key}");

		js::to_base64url(&crypto::hmac_sha256(key, input.as_bytes()))
	}

	fn issue(&self, video_id: &str, client_key: &str, iat: u64, now_ms: u64) -> String {
		let exp = (seconds(now_ms) + TICKET_TTL_SECONDS).min(iat + TICKET_MAX_LIFETIME_SECONDS);
		let signature = self.keys.first().map_or_else(String::new, |key| {
			Self::sign_with(key, video_id, iat, exp, client_key)
		});

		format!("{iat}.{exp}.{video_id}.{signature}")
	}

	/// A ticket for `video_id`, bound to `client_key` (see `client_key` in `net::client_addr`).
	#[must_use]
	pub fn sign(&self, video_id: &str, client_key: &str, now_ms: u64) -> String {
		self.issue(video_id, client_key, seconds(now_ms), now_ms)
	}

	/// The issue time of a valid ticket, or `None`. Every key is checked, with no early exit, so
	/// timing doesn't reveal which one matched.
	fn verified(
		&self,
		ticket: Option<&str>,
		video_id: Option<&str>,
		client_key: &str,
		now_ms: u64,
	) -> Option<u64> {
		let parsed = parse(ticket?)?;

		if parsed.exp <= seconds(now_ms) || parsed.exp > parsed.iat + TICKET_MAX_LIFETIME_SECONDS {
			return None;
		}

		if video_id.is_some_and(|wanted| wanted != parsed.video_id) {
			return None;
		}

		let mut valid = false;

		for key in &self.keys {
			let expected =
				Self::sign_with(key, parsed.video_id, parsed.iat, parsed.exp, client_key);
			valid |= crypto::constant_time_eq(parsed.signature, &expected);
		}

		valid.then_some(parsed.iat)
	}

	/// True for an unexpired ticket with a valid signature for `client_key`, bound to `video_id` when
	/// one is given. The proxy passes `None`: it can't know the video of an opaque googlevideo URL.
	#[must_use]
	pub fn verify(
		&self,
		ticket: Option<&str>,
		video_id: Option<&str>,
		client_key: &str,
		now_ms: u64,
	) -> bool {
		self.verified(ticket, video_id, client_key, now_ms)
			.is_some()
	}

	/// A fresh ticket for a still-valid one, keeping its `iat`; `None` once the six-hour cap is reached.
	#[must_use]
	pub fn renew(
		&self,
		ticket: Option<&str>,
		video_id: &str,
		client_key: &str,
		now_ms: u64,
	) -> Option<String> {
		let iat = self.verified(ticket, Some(video_id), client_key, now_ms)?;

		(seconds(now_ms) < iat + TICKET_MAX_LIFETIME_SECONDS)
			.then(|| self.issue(video_id, client_key, iat, now_ms))
	}
}

/// `ticketExpiry`: the unix-seconds expiry of a ticket, or 0 when malformed.
#[must_use]
pub fn ticket_expiry(ticket: &str) -> f64 {
	let expiry = ticket.split('.').nth(1).map_or(f64::NAN, js::number);

	if expiry.is_nan() { 0.0 } else { expiry }
}

/// `ticketVideoId`: the video a ticket was issued for.
#[must_use]
pub fn ticket_video_id(ticket: &str) -> &str {
	ticket.split('.').nth(2).unwrap_or("")
}
