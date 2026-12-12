//! Where the database and its migrations are, with the rules of `packages/app/src/server/config.ts`.

use std::path::{Path, PathBuf};

/// `SOUSVIDE_DATABASE_PATH` when unset.
pub const DEFAULT_DATABASE_PATH: &str = "sousvide.db";

/// `SOUSVIDE_MIGRATIONS_PATH` when unset (relative to the app package).
pub const DEFAULT_MIGRATIONS_PATH: &str = "src/db/migrations";

/// The database settings the engine shares with the app.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DbSettings {
	/// `config.databasePath`, resolved against the web process's directory.
	pub database_path: PathBuf,
	/// `config.migrationsPath`, resolved the same way.
	pub migrations_path: PathBuf,
	/// `config.dataDir`: `SOUSVIDE_DATA_DIR`, else the database's directory.
	pub data_dir: PathBuf,
	/// `config.backupDir`: `SOUSVIDE_BACKUP_DIR`, else `backups/` beside the database.
	pub backup_dir: PathBuf,
}

impl DbSettings {
	/// Reads the settings with `get` (an empty value counts as unset, as in `config.ts`). `web_dir` is
	/// where the Bun child runs: Bun resolves relative paths against it, and the engine must open the
	/// same files. A value with a NUL byte is invalid in the app (which refuses to start in
	/// production, and otherwise uses the default), so it falls back to the default here.
	#[must_use]
	pub fn from_env(get: impl Fn(&str) -> Option<String>, web_dir: &Path) -> Self {
		let path = |name: &str, default: &str| {
			let value = get(name)
				.filter(|value| !value.is_empty() && !value.contains('\0'))
				.unwrap_or_else(|| default.to_owned());
			// `path.resolve(webDir, value)`: an absolute value stays as it is
			web_dir.join(value)
		};
		let database_path = path("SOUSVIDE_DATABASE_PATH", DEFAULT_DATABASE_PATH);
		let migrations_path = path("SOUSVIDE_MIGRATIONS_PATH", DEFAULT_MIGRATIONS_PATH);
		let data_dir = get("SOUSVIDE_DATA_DIR")
			.filter(|value| !value.is_empty())
			.map_or_else(
				|| {
					database_path
						.parent()
						.map_or_else(|| web_dir.to_path_buf(), Path::to_path_buf)
				},
				|dir| web_dir.join(dir),
			);

		let database_dir = database_path
			.parent()
			.map_or_else(|| web_dir.to_path_buf(), Path::to_path_buf);
		let backup_dir = get("SOUSVIDE_BACKUP_DIR")
			.filter(|value| !value.is_empty())
			.map_or_else(|| database_dir.join("backups"), |dir| web_dir.join(dir));

		Self {
			database_path,
			migrations_path,
			data_dir,
			backup_dir,
		}
	}
}

#[cfg(test)]
mod tests {
	use std::collections::HashMap;

	use super::*;

	fn settings(pairs: &[(&str, &str)]) -> DbSettings {
		let env: HashMap<String, String> = pairs
			.iter()
			.map(|(key, value)| ((*key).to_owned(), (*value).to_owned()))
			.collect();
		DbSettings::from_env(|key| env.get(key).cloned(), Path::new("/srv/app"))
	}

	#[test]
	fn defaults_resolve_against_the_web_dir() {
		assert_eq!(
			settings(&[]),
			DbSettings {
				database_path: PathBuf::from("/srv/app/sousvide.db"),
				migrations_path: PathBuf::from("/srv/app/src/db/migrations"),
				data_dir: PathBuf::from("/srv/app"),
				backup_dir: PathBuf::from("/srv/app/backups"),
			}
		);
	}

	#[test]
	fn absolute_paths_and_the_data_dir() {
		let settings = settings(&[
			("SOUSVIDE_DATABASE_PATH", "/data/sousvide.db"),
			(
				"SOUSVIDE_MIGRATIONS_PATH",
				"/app/packages/app/src/db/migrations",
			),
			("SOUSVIDE_DATA_DIR", ""),
		]);
		assert_eq!(settings.database_path, PathBuf::from("/data/sousvide.db"));
		assert_eq!(
			settings.migrations_path,
			PathBuf::from("/app/packages/app/src/db/migrations")
		);
		assert_eq!(settings.data_dir, PathBuf::from("/data"));
		assert_eq!(settings.backup_dir, PathBuf::from("/data/backups"));

		let relative = self::settings(&[
			("SOUSVIDE_DATABASE_PATH", "db/x.db"),
			("SOUSVIDE_DATA_DIR", "state"),
		]);
		assert_eq!(relative.database_path, PathBuf::from("/srv/app/db/x.db"));
		assert_eq!(relative.data_dir, PathBuf::from("/srv/app/state"));
		assert_eq!(relative.backup_dir, PathBuf::from("/srv/app/db/backups"));

		let backups = self::settings(&[("SOUSVIDE_BACKUP_DIR", "/mnt/backups")]);
		assert_eq!(backups.backup_dir, PathBuf::from("/mnt/backups"));
		let backups = self::settings(&[("SOUSVIDE_BACKUP_DIR", "")]);
		assert_eq!(backups.backup_dir, PathBuf::from("/srv/app/backups"));
	}

	#[test]
	fn a_nul_byte_falls_back_to_the_default() {
		assert_eq!(
			settings(&[("SOUSVIDE_DATABASE_PATH", "a\0b")]).database_path,
			PathBuf::from("/srv/app/sousvide.db")
		);
	}
}
