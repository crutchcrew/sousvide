//! `initializeIdentity` for the API routes: who the request names, read through the session store
//! the media routes share, but never from its cache ([`Lookup::fresh`]).

use std::sync::Arc;

use http::request::Parts;

use crate::auth::identity::{Identity, IdentityResolver, Resolution, has_legacy_session_cookie};
use crate::auth::session_store::{Lookup, SqliteSessionStore};

/// The identity, `Some(None)` for an anonymous request, or `None` when Bun must decide: a refresh,
/// Basic credentials, the legacy cookie, or a database the engine can't read.
pub(super) async fn resolve(
	resolver: &Arc<IdentityResolver>,
	store: &Arc<SqliteSessionStore>,
	parts: &Parts,
) -> Option<Option<Identity>> {
	if has_legacy_session_cookie(&parts.headers) {
		return None;
	}

	let resolver = Arc::clone(resolver);
	let store = Arc::clone(store);
	let path = parts.uri.path().to_owned();
	let headers = parts.headers.clone();
	let now = crate::unix_ms();

	// Fresh from the database, not the two-second cache the media routes use: Bun answers a
	// revocation or a role change from memory as soon as it commits, and so must these routes
	let resolution = tokio::task::spawn_blocking(move || {
		let lookup = Lookup::fresh(&store);
		let resolution = resolver.resolve(&path, &headers, &lookup, now);

		(!lookup.failed()).then_some(resolution)
	})
	.await
	.ok()
	.flatten()?;

	match resolution {
		Resolution::SignedIn(identity) => Some(Some(identity)),
		Resolution::Anonymous { .. } => Some(None),
		Resolution::Defer(_) => None,
	}
}
