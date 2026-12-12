//! Upstream (YouTube/Google) access shared by the engine's routes.
//!
//! - [`override_rules`]: `SOUSVIDE_UPSTREAM_OVERRIDE`, the bench-only host → base URL map that points
//!   upstream hosts at a local mock. Same grammar and matching as
//!   `packages/app/src/server/upstream-override.ts`; see `bench/README.md`.

pub mod override_rules;
