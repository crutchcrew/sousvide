//! Networking primitives shared by the engine's routes.
//!
//! - [`client_addr`]: the client address behind trusted proxies (`SOUSVIDE_TRUST_PROXY`), and the
//!   keys limits and tickets are bound to.

pub mod client_addr;
