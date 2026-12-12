//! The settings the media routes read, from the same `SOUSVIDE_*` variables as
//! `packages/app/src/server/config.ts`.
//!
//! The Bun child validates the whole environment itself and stops the engine at boot when a value is
//! invalid in production. Outside production `config.ts` warns and falls back to the default, so
//! these functions fall back to the same defaults, silently: the child prints the warning.

use std::path::{Path, PathBuf};

use crate::auth::secrets;
use crate::limits::proxy_quota;
use crate::net::client_addr::TrustedProxies;
use crate::upstream::override_rules::UpstreamOverride;

/// What the media routes need to know about the instance.
#[derive(Debug, Clone)]
pub struct MediaConfig {
	/// `SOUSVIDE_ACCESS=public` (`config.public`); private by default.
	pub public_mode: bool,
	/// `SOUSVIDE_ENABLE_INVIDIOUS_API=on`.
	pub invidious_api: bool,
	/// `config.https`: TLS served by the engine, or an `https:` public origin. Picks the cookie names
	/// and adds `upgrade-insecure-requests` to the relayed CSP.
	pub https: bool,
	/// `SOUSVIDE_PROXY_DAILY_BYTES`.
	pub daily_bytes: u64,
	/// `SOUSVIDE_AUTH_SECRETS`; empty means the `auth-secret` file in [`data_dir`](Self::data_dir).
	pub auth_secrets: Vec<String>,
	/// `SOUSVIDE_DATABASE_PATH`, resolved against the web process's directory.
	pub database_path: PathBuf,
	/// `SOUSVIDE_DATA_DIR`, else the database's directory.
	pub data_dir: PathBuf,
	/// `SOUSVIDE_TRUST_PROXY`.
	pub trust_proxy: TrustedProxies,
	/// `SOUSVIDE_UPSTREAM_OVERRIDE` with `SOUSVIDE_BENCH=1`.
	pub upstream_override: Option<UpstreamOverride>,
	/// The origin of `SOUSVIDE_PUBLIC_ORIGIN`, which `siteOrigin` prefers over the request's `Host`.
	pub public_origin: Option<String>,
}

impl MediaConfig {
	/// Reads the settings with `get` (an empty value counts as unset). `web_dir` is where the Bun
	/// child runs, which relative paths are relative to. Fails only on an invalid
	/// `SOUSVIDE_UPSTREAM_OVERRIDE`, which stops the app at boot too.
	pub fn from_env(
		get: impl Fn(&str) -> Option<String>,
		web_dir: &Path,
		https: bool,
	) -> Result<Self, String> {
		let get = |name: &str| get(name).filter(|value| !value.is_empty());
		let database = get("SOUSVIDE_DATABASE_PATH")
			.filter(|path| !path.contains('\0'))
			.unwrap_or_else(|| "sousvide.db".to_owned());
		let database_path = web_dir.join(database);
		let data_dir = get("SOUSVIDE_DATA_DIR").map_or_else(
			|| {
				database_path
					.parent()
					.map_or_else(|| web_dir.to_path_buf(), Path::to_path_buf)
			},
			|dir| web_dir.join(dir),
		);

		Ok(Self {
			public_mode: get("SOUSVIDE_ACCESS").as_deref() == Some("public"),
			invidious_api: get("SOUSVIDE_ENABLE_INVIDIOUS_API").as_deref() == Some("on"),
			https,
			daily_bytes: proxy_quota::parse_daily_bytes(
				get("SOUSVIDE_PROXY_DAILY_BYTES").as_deref(),
			)
			.unwrap_or(proxy_quota::DEFAULT_DAILY_BYTES),
			auth_secrets: secrets::parse_env(get("SOUSVIDE_AUTH_SECRETS").as_deref())
				.unwrap_or_default(),
			database_path,
			data_dir,
			trust_proxy: TrustedProxies::parse_env(get("SOUSVIDE_TRUST_PROXY").as_deref())
				.unwrap_or_default(),
			public_origin: get("SOUSVIDE_PUBLIC_ORIGIN")
				.and_then(|origin| url::Url::parse(&origin).ok())
				.map(|origin| origin.origin().ascii_serialization()),
			upstream_override: UpstreamOverride::from_env(get)?,
		})
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn config(pairs: &[(&str, &str)]) -> MediaConfig {
		let pairs: Vec<(String, String)> = pairs
			.iter()
			.map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
			.collect();
		MediaConfig::from_env(
			|name| {
				pairs
					.iter()
					.find(|(key, _)| key == name)
					.map(|(_, value)| value.clone())
			},
			Path::new("/srv/app"),
			false,
		)
		.unwrap_or_else(|e| panic!("{e}"))
	}

	#[test]
	fn defaults_follow_the_app() {
		let config = config(&[]);

		assert!(!config.public_mode);
		assert!(!config.invidious_api);
		assert_eq!(config.daily_bytes, proxy_quota::DEFAULT_DAILY_BYTES);
		assert_eq!(config.database_path, Path::new("/srv/app/sousvide.db"));
		assert_eq!(config.data_dir, Path::new("/srv/app"));
		assert!(config.upstream_override.is_none());
	}

	#[test]
	fn reads_the_settings() {
		let config = config(&[
			("SOUSVIDE_ACCESS", "public"),
			("SOUSVIDE_ENABLE_INVIDIOUS_API", "on"),
			("SOUSVIDE_PROXY_DAILY_BYTES", "1000"),
			("SOUSVIDE_DATABASE_PATH", "/data/db/sousvide.db"),
			("SOUSVIDE_BENCH", "1"),
			("SOUSVIDE_UPSTREAM_OVERRIDE", "*=http://127.0.0.1:1"),
		]);

		assert!(config.public_mode);
		assert!(config.invidious_api);
		assert_eq!(config.daily_bytes, 1000);
		assert_eq!(config.database_path, Path::new("/data/db/sousvide.db"));
		assert_eq!(config.data_dir, Path::new("/data/db"));
		assert!(config.upstream_override.is_some());
	}

	#[test]
	fn invalid_values_fall_back_to_the_defaults() {
		let config = config(&[
			("SOUSVIDE_ACCESS", "everyone"),
			("SOUSVIDE_PROXY_DAILY_BYTES", "-5"),
		]);

		assert!(!config.public_mode);
		assert_eq!(config.daily_bytes, proxy_quota::DEFAULT_DAILY_BYTES);
	}
}
