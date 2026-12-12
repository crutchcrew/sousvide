//! Authentication and authorization, ported from `packages/app/src/server/auth` and the player's
//! ticket gate. Verification only: issuing sessions, rotating refresh tokens and checking passwords
//! stay in Bun (see [`identity::Deferral`]).
//!
//! - [`secrets`]: where the signing secrets come from, their key ids and the HKDF keys derived from them.
//! - [`access`]: HS256 access-token verification, as `jose`'s `jwtVerify` does it for `tokens.ts`.
//! - [`identity`]: which user a request names (bearer, cookie or Invidious API token), and when the
//!   engine must hand the request to Bun instead.
//! - [`store`]: the database reads identity resolution needs, behind [`store::SessionStore`], and
//!   [`session_store`] for the implementation over the app's SQLite file, with its short caches.
//! - [`ticket`]: playback tickets for anonymous visitors on public instances.
//! - [`ticket_gate`]: the player proxy's gate, which combines the user, the ticket and the rate limit.
//! - [`signed_url`]: HMAC-signed URLs (AirPlay and Invidious media), and [`media_url`] for the
//!   Invidious media URLs built on them.

pub mod access;
pub mod identity;
pub mod media_url;
pub mod secrets;
pub mod session_store;
pub mod signed_url;
pub mod store;
pub mod ticket;
pub mod ticket_gate;

mod crypto;
