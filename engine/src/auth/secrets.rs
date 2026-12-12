//! The secrets everything is signed with, ported from `server/auth/secrets.ts`.
//!
//! The list comes from `SOUSVIDE_AUTH_SECRETS` (comma-separated, each at least 32 UTF-16 code units)
//! or, when that is empty, from the `auth-secret` file in the data directory, which the first boot
//! generates. The first secret signs; every one of them verifies, which is how secrets rotate.
//!
//! Nothing is keyed by a raw secret except access tokens (HS256 with the secret's UTF-8 bytes, under
//! the key id [`kid`]); everything else uses a key derived with [`derive_key`].

use std::fmt;
use std::fs;
use std::io::{self, Write as _};
use std::path::Path;

use super::crypto;
use crate::js;

/// The shortest secret the app accepts, in UTF-16 code units.
pub const MIN_SECRET_LENGTH: usize = 32;

/// The file in the data directory that holds a generated secret.
pub const SECRET_FILE: &str = "auth-secret";

/// The HKDF `info` of the refresh-token successor key (`tokens.ts`).
pub const REFRESH_SUCCESSOR_INFO: &str = "refresh-successor";

/// A configuration that can't produce a usable key list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SecretsError {
	/// No secret at all; the app refuses to start without one.
	Empty,
	/// The secret at this position of the list is shorter than [`MIN_SECRET_LENGTH`].
	TooShort { index: usize },
}

impl fmt::Display for SecretsError {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		match self {
			Self::Empty => f.write_str("At least one auth secret is required"),
			Self::TooShort { index } => {
				write!(
					f,
					"Auth secret {index} must be at least {MIN_SECRET_LENGTH} characters"
				)
			}
		}
	}
}

impl std::error::Error for SecretsError {}

/// The instance's auth secrets, first one signing. `Debug` never prints them.
#[derive(Clone, PartialEq, Eq)]
pub struct AuthSecrets {
	secrets: Vec<String>,
}

impl fmt::Debug for AuthSecrets {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		f.debug_struct("AuthSecrets")
			.field("count", &self.secrets.len())
			.finish_non_exhaustive()
	}
}

impl AuthSecrets {
	/// The secrets as given, checked the way `toKeys` in `tokens.ts` checks them.
	pub fn new(secrets: Vec<String>) -> Result<Self, SecretsError> {
		if secrets.is_empty() {
			return Err(SecretsError::Empty);
		}

		if let Some(index) = secrets
			.iter()
			.position(|secret| js::utf16_len(secret) < MIN_SECRET_LENGTH)
		{
			return Err(SecretsError::TooShort { index });
		}

		Ok(Self { secrets })
	}

	/// All secrets, the signing one first.
	#[must_use]
	pub fn all(&self) -> &[String] {
		&self.secrets
	}

	/// The secret that signs.
	#[must_use]
	pub fn signing(&self) -> &str {
		// `new` guarantees at least one.
		self.secrets.first().map_or("", String::as_str)
	}

	/// `readAuthSecrets`: `configured` (`SOUSVIDE_AUTH_SECRETS`) when it has any, otherwise the
	/// `auth-secret` file in `data_dir`, trimmed, when it is long enough. `None` when neither exists.
	pub fn read(configured: &[String], data_dir: &Path) -> io::Result<Option<Self>> {
		if !configured.is_empty() {
			return Self::new(configured.to_vec())
				.map(Some)
				.map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error));
		}

		let bytes = match fs::read(data_dir.join(SECRET_FILE)) {
			Ok(bytes) => bytes,
			Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
			Err(error) => return Err(error),
		};

		// `file.text()` decodes as UTF-8 and replaces what isn't.
		let text = String::from_utf8_lossy(&bytes);
		let secret = js::trim(&text);

		Ok(Self::new(vec![secret.to_owned()]).ok())
	}

	/// `loadAuthSecrets`: [`read`](Self::read), or a new secret (32 random bytes, base64url) written to
	/// `data_dir/auth-secret` with mode 0600 when there is none. Server startup only. Like the app, it
	/// replaces a file whose secret is too short.
	pub fn load(configured: &[String], data_dir: &Path) -> io::Result<Self> {
		if let Some(existing) = Self::read(configured, data_dir)? {
			return Ok(existing);
		}

		let mut bytes = [0_u8; 32];
		getrandom::fill(&mut bytes).map_err(|error| io::Error::other(error.to_string()))?;
		let secret = js::to_base64url(&bytes);
		write_private(&data_dir.join(SECRET_FILE), secret.as_bytes())?;

		Self::new(vec![secret]).map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
	}
}

/// Creates or truncates `path` private to its owner before the secret goes in, as
/// `install -m 600 /dev/null <path>` does in the app.
fn write_private(path: &Path, contents: &[u8]) -> io::Result<()> {
	let mut options = fs::OpenOptions::new();
	options.write(true).create(true).truncate(true);

	#[cfg(unix)]
	{
		use std::os::unix::fs::{OpenOptionsExt as _, PermissionsExt as _};

		options.mode(0o600);
		let mut file = options.open(path)?;
		// An existing file keeps its mode on open, so set it before writing.
		file.set_permissions(fs::Permissions::from_mode(0o600))?;
		file.write_all(contents)?;
		file.sync_all()
	}

	#[cfg(not(unix))]
	{
		let mut file = options.open(path)?;
		file.write_all(contents)?;
		file.sync_all()
	}
}

/// Parses `SOUSVIDE_AUTH_SECRETS` the way the config schema does: split on commas, trim each, drop
/// empty ones, and require every remaining secret to be at least 32 UTF-16 code units. An unset or
/// empty variable is an empty list. The app answers an invalid value by failing in production and
/// falling back to the default (empty) otherwise; that choice belongs to the config layer.
pub fn parse_env(value: Option<&str>) -> Result<Vec<String>, SecretsError> {
	let secrets: Vec<String> = value
		.unwrap_or("")
		.split(',')
		.map(js::trim)
		.filter(|secret| !secret.is_empty())
		.map(str::to_owned)
		.collect();

	match secrets
		.iter()
		.position(|secret| js::utf16_len(secret) < MIN_SECRET_LENGTH)
	{
		Some(index) => Err(SecretsError::TooShort { index }),
		None => Ok(secrets),
	}
}

/// The key id of a secret: the first 16 hex digits of its SHA-256.
#[must_use]
pub fn kid(secret: &str) -> String {
	let mut hex = crypto::sha256_hex(secret);
	hex.truncate(16);
	hex
}

/// `deriveKey`: a 32-byte key for one purpose, HKDF-SHA-256 over the secret with an empty salt.
#[must_use]
pub fn derive_key(secret: &str, info: &str) -> [u8; 32] {
	crypto::hkdf_sha256(secret, info)
}
