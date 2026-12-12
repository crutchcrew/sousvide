//! Parity tests: every expected value in `tests/fixtures/*.json` was produced by the TypeScript app's
//! own modules (`tests/fixtures/generate.ts`), and the Rust ports must agree on every case.
//! Regenerate the fixtures with `bun engine/tests/fixtures/generate.ts` from the repository root.

mod access;
mod client_addr;
mod identity;
mod limits;
mod secrets;
mod signed_urls;
mod tickets;

use std::collections::HashMap;
use std::error::Error;
use std::hash::BuildHasher;
use std::path::PathBuf;

use serde::de::DeserializeOwned;
use sousvide_engine::auth::secrets::AuthSecrets;

pub type TestResult = Result<(), Box<dyn Error>>;

/// The instant the generator's clock starts at: 2026-06-01T00:00:00Z.
pub const START_MS: u64 = 1_780_272_000_000;

pub fn fixture<T: DeserializeOwned>(name: &str) -> Result<T, Box<dyn Error>> {
	let path: PathBuf = [
		env!("CARGO_MANIFEST_DIR"),
		"tests",
		"fixtures",
		&format!("{name}.json"),
	]
	.iter()
	.collect();
	let text = std::fs::read_to_string(&path)?;

	Ok(serde_json::from_str(&text)?)
}

pub fn keyset<H: BuildHasher>(
	keysets: &HashMap<String, Vec<String>, H>,
	name: &str,
) -> Result<AuthSecrets, Box<dyn Error>> {
	let secrets = keysets
		.get(name)
		.ok_or_else(|| format!("no keyset {name}"))?;

	Ok(AuthSecrets::new(secrets.clone())?)
}

/// The keysets the generator signs with, by name (`tickets.json` lists them).
pub fn keysets() -> Result<HashMap<String, Vec<String>>, Box<dyn Error>> {
	#[derive(serde::Deserialize)]
	struct Keysets {
		keysets: HashMap<String, Vec<String>>,
	}

	Ok(fixture::<Keysets>("tickets")?.keysets)
}
