//! sousvide-engine's library: the building blocks the engine's routes share with the TypeScript app.
//!
//! Every module here ports a piece of `packages/app` and must decide exactly what the TypeScript
//! decides, because during the migration both processes judge the same requests: a ticket minted by
//! Bun is verified by the engine, a client key computed by the engine is signed into a ticket that Bun
//! checks, and so on. The tests under `engine/tests/` load fixtures that the TypeScript code itself
//! generated (`engine/tests/fixtures/generate.ts`) and check the ports against every case.
//!
//! - [`api`]: the JSON API routes the engine answers itself (`api:<area>`), their auth, limits and
//!   the cache invalidations they send Bun.
//! - [`auth`]: access tokens, playback tickets, signed URLs and how a request names its user.
//! - [`net`]: the client address behind trusted proxies, and the keys limits are counted by.
//! - [`limits`]: the token-bucket limiter, the anonymous budget, the proxy quota and stream slots.
//! - [`db`]: the app's SQLite database (a writer, a pool of readers) and the drizzle-compatible
//!   migrator.
//! - [`jobs`]: the background job runner and the jobs the engine owns (`jobs:<name>`).
//! - [`images`]: the image routes (`/_image`, `/vi`, `/ggpht`, `/img`, `/avatars`), their transform
//!   and their disk cache.
//!
//! The modules take plain inputs (`&http::HeaderMap`, `&str` addresses, a clock in milliseconds) and
//! return plain decisions, so the axum layer can call them without this crate knowing about axum.

pub mod api;
pub mod auth;
pub mod db;
pub mod images;
pub mod jobs;
pub mod limits;
pub mod media;
pub mod net;
pub mod upstream;

mod js;

static APP_VERSION: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// Records the app's version (its `package.json`), which `GET /api/instance` reports; the binary
/// sets it once at boot.
pub fn set_app_version(version: &str) {
	let _ = APP_VERSION.set(version.to_owned());
}

/// The app's version as [`set_app_version`] recorded it, else the engine's own.
#[must_use]
pub fn app_version() -> &'static str {
	APP_VERSION
		.get()
		.map_or(env!("CARGO_PKG_VERSION"), String::as_str)
}

/// Milliseconds since the Unix epoch on the wall clock, which is what the TypeScript side's
/// `Date.now()` reads. Limits, tickets and tokens all count time this way, so both processes agree.
#[must_use]
pub fn unix_ms() -> u64 {
	std::time::SystemTime::now()
		.duration_since(std::time::UNIX_EPOCH)
		.map_or(0, |elapsed| {
			u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
		})
}
