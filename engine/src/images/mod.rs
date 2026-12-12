//! The image routes (feature `images`, `engine/PLAN.md` M1.b), ported from
//! `packages/app/src/server/image*.ts`, `avatar.ts`, `invidious/image-routes.ts` and the pages under
//! `src/pages/{vi,ggpht,img,avatars}`.
//!
//! - [`service`]: the routes themselves, and when the engine leaves a request to Bun.
//! - [`paths`]: which route a path names, and each route's path rules.
//! - [`params`]: the `/_image` query: Astro's parsing, `remotePatterns`, the app's allow-lists and the
//!   cache key.
//! - [`pipeline`]: the transform (decode, resize, crop, lossy WebP), as sharp does it.
//! - [`cache`]: the on-disk transform cache, in the app's format.
//! - [`single_flight`]: one transform per key at a time.
//! - [`fetch`]: the upstream client, behind [`fetch::ImageUpstream`].
//! - [`db`]: read-only SQLite: avatars and the session reads identity needs.
//! - [`settings`]: the settings these read, with the app's defaults.

pub mod cache;
pub mod db;
pub mod fetch;
pub mod params;
pub mod paths;
pub mod pipeline;
pub mod service;
pub mod settings;
pub mod single_flight;

pub use service::{Handled, ImageRequest, ImageService};
pub use settings::ImageSettings;

#[cfg(test)]
pub(crate) mod test_support {
	use std::path::PathBuf;

	/// A fresh directory under the system's temporary directory, removed on drop.
	pub(crate) struct TempDir(pub PathBuf);

	impl TempDir {
		pub(crate) fn new(label: &str) -> Self {
			let mut random = [0_u8; 8];
			let _ = getrandom::fill(&mut random);
			let suffix = u64::from_le_bytes(random);
			let path = std::env::temp_dir().join(format!("sousvide-{label}-{suffix:016x}"));
			std::fs::create_dir_all(&path).unwrap_or_else(|e| panic!("{e}"));
			Self(path)
		}
	}

	impl Drop for TempDir {
		fn drop(&mut self) {
			let _ = std::fs::remove_dir_all(&self.0);
		}
	}
}
