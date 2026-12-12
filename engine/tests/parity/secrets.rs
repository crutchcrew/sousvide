use std::fmt::Write as _;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use serde::Deserialize;
use serde_json::Value;
use sousvide_engine::auth::secrets::{AuthSecrets, derive_key, kid, parse_env};
use sousvide_engine::limits::proxy_quota::parse_daily_bytes;
use sousvide_engine::net::client_addr::TrustedProxies;

use crate::{TestResult, fixture};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Fixture {
	env: Vec<EnvCase>,
	trust_proxy_env: Vec<EnvCase>,
	daily_bytes_env: Vec<EnvCase>,
	files: Vec<FileCase>,
	kids: Vec<KidCase>,
	derived: Vec<DerivedCase>,
}

#[derive(Deserialize)]
struct EnvCase {
	value: String,
	result: Value,
}

#[derive(Deserialize)]
struct FileCase {
	contents: Option<String>,
	configured: Option<Vec<String>>,
	result: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct KidCase {
	secret: String,
	kid: String,
}

#[derive(Deserialize)]
struct DerivedCase {
	secret: String,
	info: String,
	key: String,
}

fn expected_list(result: &Value) -> Option<Vec<String>> {
	let list = result.get("ok")?.as_array()?;

	Some(
		list.iter()
			.filter_map(Value::as_str)
			.map(str::to_owned)
			.collect(),
	)
}

fn hex(bytes: &[u8]) -> String {
	bytes
		.iter()
		.fold(String::with_capacity(bytes.len() * 2), |mut out, byte| {
			// Writing to a `String` can't fail.
			let _ = write!(out, "{byte:02x}");
			out
		})
}

/// An empty directory of its own under the system's temporary directory.
fn scratch_dir() -> Result<PathBuf, std::io::Error> {
	static NEXT: AtomicU32 = AtomicU32::new(0);

	let dir = std::env::temp_dir().join(format!(
		"sousvide-engine-secrets-{}-{}",
		std::process::id(),
		NEXT.fetch_add(1, Ordering::Relaxed)
	));
	let _ = std::fs::remove_dir_all(&dir);
	std::fs::create_dir_all(&dir)?;

	Ok(dir)
}

#[test]
fn env_lists_parse_like_the_config_schema() -> TestResult {
	let fixture: Fixture = fixture("secrets")?;

	for case in &fixture.env {
		assert_eq!(
			parse_env(Some(&case.value)).ok(),
			expected_list(&case.result),
			"{:?}",
			case.value
		);
	}

	for case in &fixture.trust_proxy_env {
		let parsed = TrustedProxies::parse_env(Some(&case.value))
			.ok()
			.map(|list| list.entries().to_vec());
		assert_eq!(parsed, expected_list(&case.result), "{:?}", case.value);
	}

	for case in &fixture.daily_bytes_env {
		let expected = case.result.get("ok").and_then(Value::as_u64);
		assert_eq!(
			parse_daily_bytes(Some(&case.value)),
			expected,
			"{:?}",
			case.value
		);
	}

	Ok(())
}

#[test]
fn the_secret_file_reads_like_read_auth_secrets() -> TestResult {
	let fixture: Fixture = fixture("secrets")?;
	let dir = scratch_dir()?;

	for case in &fixture.files {
		let file = dir.join("auth-secret");
		let _ = std::fs::remove_file(&file);

		if let Some(contents) = &case.contents {
			std::fs::write(&file, contents)?;
		}

		let configured = case.configured.clone().unwrap_or_default();
		let read = AuthSecrets::read(&configured, &dir)?.map(|secrets| secrets.all().to_vec());
		assert_eq!(read, case.result, "{:?}", case.contents);
	}

	std::fs::remove_dir_all(&dir)?;

	Ok(())
}

#[test]
fn a_missing_secret_is_generated_private_and_kept() -> TestResult {
	let dir = scratch_dir()?;
	let first = AuthSecrets::load(&[], &dir)?;
	let again = AuthSecrets::load(&[], &dir)?;

	assert_eq!(first, again);
	assert_eq!(first.signing().len(), 43);

	#[cfg(unix)]
	{
		use std::os::unix::fs::PermissionsExt as _;

		let mode = std::fs::metadata(dir.join("auth-secret"))?
			.permissions()
			.mode();
		assert_eq!(mode & 0o777, 0o600);
	}

	// A secret too short to use is replaced, as the app does.
	std::fs::write(dir.join("auth-secret"), "short")?;
	let replaced = AuthSecrets::load(&[], &dir)?;
	assert_ne!(replaced, first);
	assert_eq!(
		std::fs::read_to_string(dir.join("auth-secret"))?,
		replaced.signing()
	);

	std::fs::remove_dir_all(&dir)?;

	Ok(())
}

#[test]
fn key_ids_and_derived_keys_match() -> TestResult {
	let fixture: Fixture = fixture("secrets")?;

	for case in &fixture.kids {
		assert_eq!(kid(&case.secret), case.kid);
	}

	for case in &fixture.derived {
		assert_eq!(
			hex(&derive_key(&case.secret, &case.info)),
			case.key,
			"{}",
			case.info
		);
	}

	Ok(())
}
