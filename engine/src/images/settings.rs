//! The settings the image routes read, with the rules and defaults of `packages/app/src/server/config.ts`.
//!
//! The Bun child validates the whole environment again at boot and refuses to start in production
//! when a value is invalid, which stops the engine with it. So an invalid value here falls back to the
//! app's default silently: the child prints the warning, once.
//!
//! Relative paths resolve against the directory the child runs in (`SOUSVIDE_WEB_DIR`), because that
//! is where Bun resolves them: the engine may run from elsewhere, and both must open the same
//! database and the same cache directory.

use std::path::{Path, PathBuf};

use crate::auth::secrets;
use crate::upstream::override_rules::UpstreamOverride;

/// `SOUSVIDE_IMAGE_CACHE_BYTES` when unset: 512 MiB.
pub const DEFAULT_CACHE_BYTES: u64 = 536_870_912;

/// What the image routes need to know about the instance.
#[derive(Debug, Clone)]
pub struct ImageSettings {
	/// `config.imageCacheDir`.
	pub cache_dir: PathBuf,
	/// `config.imageCacheBytes`.
	pub cache_bytes: u64,
	/// `config.databasePath`, absolute.
	pub database_path: PathBuf,
	/// `config.dataDir`, where the generated `auth-secret` lives.
	pub data_dir: PathBuf,
	/// `SOUSVIDE_ACCESS=public`.
	pub public_mode: bool,
	/// `SOUSVIDE_ENABLE_INVIDIOUS_API=on`.
	pub invidious_api: bool,
	/// `config.https`: picks the access-cookie name.
	pub https: bool,
	/// `SOUSVIDE_AUTH_SECRETS`; empty means the `auth-secret` file.
	pub auth_secrets: Vec<String>,
	/// The bench-only `SOUSVIDE_UPSTREAM_OVERRIDE`.
	pub upstream_override: Option<UpstreamOverride>,
}

/// `path.resolve(base, value)` for the forms a setting takes.
fn resolve(base: &Path, value: &Path) -> PathBuf {
	if value.is_absolute() {
		value.to_path_buf()
	} else {
		base.join(value)
	}
}

/// `ArkType`'s `string.integer.parse` followed by `number.integer > 0`.
fn positive_integer(value: &str) -> Option<u64> {
	let digits = value.strip_prefix('-').unwrap_or(value);

	if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
		return None;
	}

	if value.starts_with('-') {
		return None;
	}

	value.parse::<u64>().ok().filter(|bytes| *bytes > 0)
}

impl ImageSettings {
	/// Reads the settings from an environment snapshot (empty values already dropped). `base` is the
	/// child's working directory; `https` is the engine's `config.https`.
	///
	/// # Errors
	///
	/// A malformed `SOUSVIDE_UPSTREAM_OVERRIDE` in bench mode, which must stop the server rather than
	/// send benchmark traffic upstream.
	pub fn from_env(
		get: impl Fn(&str) -> Option<String>,
		base: &Path,
		https: bool,
	) -> Result<Self, String> {
		let database_path = resolve(
			base,
			Path::new(&get("SOUSVIDE_DATABASE_PATH").unwrap_or_else(|| "sousvide.db".to_owned())),
		);
		let db_dir = database_path
			.parent()
			.map_or_else(|| base.to_path_buf(), Path::to_path_buf);
		let data_dir = get("SOUSVIDE_DATA_DIR")
			.map_or_else(|| db_dir.clone(), |dir| resolve(base, Path::new(&dir)));
		let cache_dir = get("SOUSVIDE_IMAGE_CACHE_DIR").map_or_else(
			|| data_dir.join("image-cache"),
			|dir| resolve(base, Path::new(&dir)),
		);
		let cache_bytes = get("SOUSVIDE_IMAGE_CACHE_BYTES")
			.as_deref()
			.and_then(positive_integer)
			.unwrap_or(DEFAULT_CACHE_BYTES);
		let auth_secrets =
			secrets::parse_env(get("SOUSVIDE_AUTH_SECRETS").as_deref()).unwrap_or_default();
		let upstream_override = UpstreamOverride::from_env(&get)?;

		Ok(Self {
			cache_dir,
			cache_bytes,
			database_path,
			data_dir,
			public_mode: get("SOUSVIDE_ACCESS").as_deref() == Some("public"),
			invidious_api: get("SOUSVIDE_ENABLE_INVIDIOUS_API").as_deref() == Some("on"),
			https,
			auth_secrets,
			upstream_override,
		})
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::collections::HashMap;

	fn settings(pairs: &[(&str, &str)]) -> ImageSettings {
		let env: HashMap<String, String> = pairs
			.iter()
			.map(|(key, value)| ((*key).to_owned(), (*value).to_owned()))
			.collect();

		ImageSettings::from_env(|key| env.get(key).cloned(), Path::new("/app"), false)
			.unwrap_or_else(|error| panic!("{error}"))
	}

	#[test]
	fn defaults_follow_the_database_directory() {
		let settings = settings(&[]);

		assert_eq!(settings.database_path, PathBuf::from("/app/sousvide.db"));
		assert_eq!(settings.data_dir, PathBuf::from("/app"));
		assert_eq!(settings.cache_dir, PathBuf::from("/app/image-cache"));
		assert_eq!(settings.cache_bytes, DEFAULT_CACHE_BYTES);
		assert!(!settings.public_mode);
		assert!(!settings.invidious_api);
	}

	#[test]
	fn the_cache_lives_under_the_data_directory_unless_set() {
		let settings = settings(&[
			("SOUSVIDE_DATABASE_PATH", "/data/db/sousvide.db"),
			("SOUSVIDE_DATA_DIR", "/data/files"),
		]);

		assert_eq!(settings.data_dir, PathBuf::from("/data/files"));
		assert_eq!(settings.cache_dir, PathBuf::from("/data/files/image-cache"));

		let settings = settings_with_cache();
		assert_eq!(settings.cache_dir, PathBuf::from("/app/cache"));
	}

	fn settings_with_cache() -> ImageSettings {
		settings(&[("SOUSVIDE_IMAGE_CACHE_DIR", "cache")])
	}

	#[test]
	fn cache_bytes_must_be_a_positive_integer() {
		assert_eq!(
			settings(&[("SOUSVIDE_IMAGE_CACHE_BYTES", "1024")]).cache_bytes,
			1024
		);

		for invalid in ["0", "-5", "1.5", "abc", "+7", " 9"] {
			assert_eq!(
				settings(&[("SOUSVIDE_IMAGE_CACHE_BYTES", invalid)]).cache_bytes,
				DEFAULT_CACHE_BYTES,
				"{invalid}"
			);
		}
	}

	#[test]
	fn access_and_invidious_flags() {
		let settings = settings(&[
			("SOUSVIDE_ACCESS", "public"),
			("SOUSVIDE_ENABLE_INVIDIOUS_API", "on"),
		]);

		assert!(settings.public_mode);
		assert!(settings.invidious_api);
	}
}
