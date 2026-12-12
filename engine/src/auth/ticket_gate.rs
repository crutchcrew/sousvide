//! The player proxy's gate, ported from `features/player/server/ticket-gate.ts`.
//!
//! Before the proxy looks at a request it takes a token from the caller's `proxy` bucket (429 when
//! empty), then refuses a caller who may not play: anyone signed out on a private instance, and on a
//! public instance anyone signed out without a valid playback ticket (401 `sign in`). The proxy can't
//! bind a ticket to a video (googlevideo URLs are opaque), so it checks the signature, the client and
//! the expiry only; the per-video routes pin the video.

use super::ticket::Tickets;
use crate::limits::log::LimitLog;
use crate::limits::rate::{RateLimiter, rules};
use crate::limits::refusal::Refusal;
use crate::net::client_addr::{client_key, subject_group, subject_key};

/// What the gate needs from a request.
#[derive(Debug, Clone, Copy)]
pub struct Caller<'a> {
	/// The signed-in user's id, if any.
	pub user_id: Option<&'a str>,
	/// The client address ([`TrustedProxies::client_ip`](crate::net::client_addr::TrustedProxies::client_ip)).
	pub client_ip: &'a str,
	/// The `x-sousvide-ticket` header.
	pub ticket: Option<&'a str>,
}

/// The state the gate reads: the instance's mode, its limiter, tickets and limit log.
#[derive(Debug, Clone, Copy)]
pub struct Gate<'a> {
	/// `SOUSVIDE_ACCESS=public`.
	pub public_mode: bool,
	pub limiter: &'a RateLimiter,
	pub tickets: &'a Tickets,
	pub log: &'a LimitLog,
}

impl Gate<'_> {
	/// `needsSignIn`: a private instance and nobody signed in.
	#[must_use]
	pub fn needs_sign_in(&self, caller: &Caller<'_>) -> bool {
		!self.public_mode && caller.user_id.is_none()
	}

	/// `ticketDenied`: whether a signed-out request on a public instance lacks a valid ticket (for
	/// `video_id`, or any video when `None`). Signed-in users and private instances are never denied here.
	#[must_use]
	pub fn ticket_denied(&self, caller: &Caller<'_>, video_id: Option<&str>, now_ms: u64) -> bool {
		if caller.user_id.is_some() || !self.public_mode {
			return false;
		}

		!self.tickets.verify(
			caller.ticket,
			video_id,
			&client_key(caller.client_ip),
			now_ms,
		)
	}

	/// `proxyDenied`: private mode without a user, or public mode without a valid ticket.
	#[must_use]
	pub fn proxy_denied(&self, caller: &Caller<'_>, now_ms: u64) -> bool {
		self.needs_sign_in(caller) || self.ticket_denied(caller, None, now_ms)
	}

	/// `playerRetryAfter`: seconds until the caller's `player` bucket (PO tokens and ticket minting)
	/// has a token, or `None` when under the limit. Takes a token.
	#[must_use]
	pub fn player_retry_after(&self, caller: &Caller<'_>, now_ms: u64) -> Option<u64> {
		let subject = subject_key(caller.user_id, caller.client_ip);
		let group = subject_group(caller.user_id, caller.client_ip);

		self.limiter.check(
			&[(&format!("{subject}:player"), rules::PLAYER, &group)],
			now_ms,
		)
	}

	/// `proxyLimited`: the 429 for a caller over the `proxy` bucket (media segments and storyboard
	/// sheets), or `None`. Takes a token.
	#[must_use]
	pub fn proxy_limited(&self, caller: &Caller<'_>, now_ms: u64) -> Option<Refusal> {
		let subject = subject_key(caller.user_id, caller.client_ip);
		let group = subject_group(caller.user_id, caller.client_ip);
		let retry_after = self.limiter.check(
			&[(&format!("{subject}:proxy"), rules::PROXY_REQUESTS, &group)],
			now_ms,
		)?;

		self.log
			.record("proxy-requests", &subject, retry_after, now_ms);

		Some(Refusal::too_many_requests(retry_after))
	}

	/// `proxyGate`: the 429 or 401 for a request the proxy refuses before looking at it, or `None`.
	#[must_use]
	pub fn proxy_gate(&self, caller: &Caller<'_>, now_ms: u64) -> Option<Refusal> {
		self.proxy_limited(caller, now_ms)
			.or_else(|| self.proxy_denied(caller, now_ms).then(Refusal::sign_in))
	}
}
