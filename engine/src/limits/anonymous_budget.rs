//! The public-mode budget of signed-out requests, ported from `server/anonymous-budget.ts`.
//!
//! Each signed-out client has a bucket for pages that can reach YouTube and one for Astro's image
//! endpoint, and one instance-wide bucket per kind caps all of them together. A watch-document
//! request that carries a valid ticket for its video has already been paid for by the page that
//! minted the ticket. Signed-in users and private instances are never limited here.

use super::rate::{RateLimiter, rules};
use super::refusal::Refusal;
use crate::auth::ticket::Tickets;
use crate::net::client_addr::{client_key, subject_group};

/// The watch document and its comments and transcript: `/api/watch/<videoId>[/…]`.
const WATCH_API: &str = "/api/watch/";

/// Routes that call YouTube on a cache miss: the pages, and the API reads behind the same screens.
const UPSTREAM_PREFIXES: [&str; 6] = [
	"/shorts/",
	"/@",
	"/channel/",
	WATCH_API,
	"/api/channels/",
	"/api/playlists/",
];

/// What a signed-out request draws on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BudgetKind {
	/// Pages and API reads that can call YouTube.
	Pages,
	/// Astro's `/_image` endpoint, which re-encodes on every request.
	Images,
}

/// `anonymousBudget`: the budget a path draws on, if any.
#[must_use]
pub fn budget_kind(path: &str) -> Option<BudgetKind> {
	let exact = if path.len() > 1 {
		path.strip_suffix('/').unwrap_or(path)
	} else {
		path
	};

	if exact == "/_image" {
		return Some(BudgetKind::Images);
	}

	(exact == "/watch"
		|| exact == "/playlist"
		|| UPSTREAM_PREFIXES
			.iter()
			.any(|prefix| path.starts_with(prefix)))
	.then_some(BudgetKind::Pages)
}

/// One signed-out request, as the budget needs it.
#[derive(Debug, Clone, Copy)]
pub struct AnonymousRequest<'a> {
	pub path: &'a str,
	/// The request's user id, if it is signed in.
	pub user_id: Option<&'a str>,
	/// The client address ([`TrustedProxies::client_ip`](crate::net::client_addr::TrustedProxies::client_ip)).
	pub client_ip: &'a str,
	/// The `x-sousvide-ticket` header.
	pub ticket: Option<&'a str>,
}

/// `anonymousBudgetDenial`: the 429 for a signed-out visitor who has used up a budget on a public
/// instance, or `None` to let the request through.
#[must_use]
pub fn anonymous_budget_denial(
	request: &AnonymousRequest<'_>,
	public_mode: bool,
	limiter: &RateLimiter,
	tickets: &Tickets,
	now_ms: u64,
) -> Option<Refusal> {
	let kind = budget_kind(request.path)?;

	if request.user_id.is_some() || !public_mode {
		return None;
	}

	let client = client_key(request.client_ip);

	if let Some(rest) = request.path.strip_prefix(WATCH_API) {
		let video_id = rest.split('/').next().unwrap_or("");

		if tickets.verify(request.ticket, Some(video_id), &client, now_ms) {
			return None;
		}
	}

	let group = subject_group(None, request.client_ip);

	let retry_after = match kind {
		BudgetKind::Pages => limiter.check(
			&[
				(
					&format!("ip:{client}:pages"),
					rules::ANONYMOUS_PAGES,
					&group,
				),
				(
					"anonymous:pages",
					rules::ANONYMOUS_PAGES_GLOBAL,
					"anonymous",
				),
			],
			now_ms,
		),
		BudgetKind::Images => limiter.check(
			&[
				(
					&format!("ip:{client}:images"),
					rules::ANONYMOUS_IMAGES,
					&group,
				),
				(
					"anonymous:images",
					rules::ANONYMOUS_IMAGES_GLOBAL,
					"anonymous",
				),
			],
			now_ms,
		),
	}?;

	Some(Refusal::too_many_requests(retry_after))
}
