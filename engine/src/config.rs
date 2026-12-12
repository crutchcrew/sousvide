//! The `SOUSVIDE_*` settings the front door reads, validated the way
//! `packages/app/src/server/config.ts` validates them.
//!
//! Only the fields the engine needs are checked here; the Bun child still validates the whole
//! environment it inherits. Messages, their order and the development fallback follow the TS module:
//!
//! - an empty value counts as unset, and a Kubernetes `SOUSVIDE_PORT=tcp://…` service link is ignored;
//! - with `NODE_ENV=production` an invalid value stops the process (`Invalid configuration:` and exit 1);
//! - otherwise it is reported as a warning and its default is used instead.

use std::collections::HashMap;
use std::fmt;
use std::path::PathBuf;
use std::time::Duration;

use url::Url;

use sousvide_engine::net::client_addr::{TrustedProxies, env_entries};

/// The environment as `config.ts` sees it: name to value, empty values already removed.
pub type Env = HashMap<String, String>;

/// The port the Bun child listens on when `SOUSVIDE_WEB_PORT` is unset.
pub const DEFAULT_WEB_PORT: u16 = 7677;

/// The port the Node adapter listens on when neither `SOUSVIDE_PORT` nor `PORT` is set
/// (`astro.config.ts`).
pub const DEFAULT_PORT: u16 = 7676;

const DEFAULT_HSTS_MAX_AGE: u64 = 31_536_000;

/// Settings from before every name took the `SOUSVIDE_` prefix (`config-renamed.ts`).
const RENAMED_SETTINGS: &[&str] = &[
	"AISLIST_URL",
	"AUTH_SECRETS",
	"BACKUP_DIR",
	"CANARY_WEBHOOK_URL",
	"DATABASE_PATH",
	"DATA_DIR",
	"ENABLE_AISLIST",
	"ENABLE_INVIDIOUS_API",
	"HSTS",
	"HSTS_INCLUDE_SUBDOMAINS",
	"HSTS_MAX_AGE",
	"HTTP_REDIRECT_PORT",
	"IMAGE_CACHE_BYTES",
	"IMAGE_CACHE_DIR",
	"METRICS_TOKEN",
	"MIGRATIONS_PATH",
	"PASSWORD_CONCURRENCY",
	"PROXY_DAILY_BYTES",
	"PUBLIC_DOCS",
	"PUBLIC_ORIGIN",
	"SPONSORBLOCK_URL",
	"TLS_CERT_PATH",
	"TLS_KEY_PATH",
	"TRUST_PROXY",
	"YOUTUBE_DISLIKES_ENABLED",
	"YOUTUBE_DISLIKES_URL_OVERRIDE",
];

const ADAPTER_SETTINGS: &[&str] = &["HOST", "PORT"];

/// One rejected setting: `path: message`, as `config.ts` prints it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Issue {
	pub path: String,
	pub message: String,
}

impl Issue {
	fn new(path: impl Into<String>, message: impl Into<String>) -> Self {
		Self {
			path: path.into(),
			message: message.into(),
		}
	}

	/// The setting the issue belongs to: `SOUSVIDE_TRUST_PROXY.1` belongs to `SOUSVIDE_TRUST_PROXY`.
	fn key(&self) -> &str {
		self.path.split('.').next().unwrap_or(&self.path)
	}
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConfigError {
	/// Settings still set under their pre-`SOUSVIDE_` names, in production.
	Renamed(String),
	/// Invalid values.
	Invalid(Vec<Issue>),
}

impl fmt::Display for ConfigError {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		match self {
			Self::Renamed(message) => f.write_str(message),
			Self::Invalid(issues) => f.write_str(&invalid_message(issues)),
		}
	}
}

impl std::error::Error for ConfigError {}

/// `Invalid configuration:` followed by one `path: message` line per issue.
#[must_use]
pub fn invalid_message(issues: &[Issue]) -> String {
	let mut message = String::from("Invalid configuration:");

	for issue in issues {
		message.push('\n');
		message.push_str(&issue.path);
		message.push_str(": ");
		message.push_str(&issue.message);
	}

	message
}

/// TLS files; `main` checks they are readable before anything listens, like `src/start.ts`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tls {
	pub cert_path: PathBuf,
	pub key_path: PathBuf,
}

/// What to run as the Bun child.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebCommand {
	/// `bun src/start.ts`, the default.
	Bun,
	/// `SOUSVIDE_WEB_COMMAND`, run through `/bin/sh -c 'exec …'` (tests and unusual layouts).
	Shell(String),
}

#[derive(Debug, Clone)]
pub struct Config {
	pub production: bool,
	/// The features the engine serves itself (`SOUSVIDE_ENGINE_FEATURES`); the child gets them as
	/// `SOUSVIDE_ENGINE_OWNS` and stands down for each.
	pub features: Vec<String>,
	/// The address the public listener binds: `SOUSVIDE_HOST`, else `HOST`, else `localhost`.
	pub host: String,
	/// The public port: `SOUSVIDE_PORT`, else `PORT`, else 7676 (`adapterPort`).
	pub port: u16,
	pub public_origin: Option<Url>,
	pub trust_proxy: TrustedProxies,
	pub metrics_token: Option<String>,
	pub tls: Option<Tls>,
	pub http_redirect_port: Option<u16>,
	/// The address of the redirect listener: `SOUSVIDE_HOST`, else `HOST`, else `0.0.0.0`.
	pub redirect_host: String,
	/// The `Strict-Transport-Security` value the engine sends, if any (`config.hsts`).
	pub hsts: Option<String>,
	pub web_port: u16,
	pub web_dir: Option<PathBuf>,
	pub web_command: WebCommand,
	/// The hung-child watchdog (`SOUSVIDE_WEB_LIVENESS_*`).
	pub liveness: Liveness,
}

/// The hung-child watchdog: once the child has answered, the engine checks `/healthz` every `interval`
/// on a connection of its own; `failures` checks in a row without an answer within `timeout` stop the
/// child (SIGTERM, then SIGKILL after `timeout` again) and restart it with the usual backoff.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Liveness {
	/// `None` turns the watchdog off (`SOUSVIDE_WEB_LIVENESS_INTERVAL_MS=0`).
	pub interval: Option<Duration>,
	pub timeout: Duration,
	pub failures: u32,
}

impl Default for Liveness {
	/// Every 10 s, 5 s to answer, 3 misses: a child is restarted after 30–45 s without answers, far
	/// beyond a slow page or a burst of requests, which Bun interleaves with the probe.
	fn default() -> Self {
		Self {
			interval: Some(Duration::from_secs(10)),
			timeout: Duration::from_secs(5),
			failures: 3,
		}
	}
}

/// The environment `config.ts` validates: empty values count as unset (except the `SponsorBlock` URL,
/// where empty means off), and Kubernetes' `SOUSVIDE_PORT=tcp://…` service link is not this setting.
pub fn snapshot(source: impl IntoIterator<Item = (String, String)>) -> Env {
	source
		.into_iter()
		.filter(|(key, value)| {
			(!value.is_empty() || key == "SOUSVIDE_SPONSORBLOCK_URL" || key == "SPONSORBLOCK_URL")
				&& !kubernetes_service_link(key, value)
		})
		.collect()
}

fn kubernetes_service_link(key: &str, value: &str) -> bool {
	key == "SOUSVIDE_PORT"
		&& ["tcp://", "udp://", "sctp://"]
			.iter()
			.any(|scheme| value.starts_with(scheme))
}

/// The renames to report for `env`, or `None` when it uses no old name (`config-renamed.ts`).
#[must_use]
pub fn renamed_settings_message(env: &Env) -> Option<String> {
	let renamed: Vec<&str> = RENAMED_SETTINGS
		.iter()
		.filter(|name| env.contains_key(**name))
		.chain(ADAPTER_SETTINGS.iter().filter(|name| {
			match (env.get(**name), env.get(&format!("SOUSVIDE_{name}"))) {
				(Some(old), Some(current)) => old != current,
				_ => false,
			}
		}))
		.copied()
		.collect();

	if renamed.is_empty() {
		return None;
	}

	let lines: Vec<String> = renamed
		.iter()
		.map(|name| format!("{name} is now SOUSVIDE_{name}"))
		.collect();

	Some(format!(
		"Renamed settings, set them under their new names:\n{}",
		lines.join("\n")
	))
}

/// The port the Node adapter would listen on: `SOUSVIDE_PORT`, else `PORT`, else 7676
/// (`adapterPort` in `src/server/http-redirect.ts`). `None` when `PORT` is not a port.
#[must_use]
pub fn adapter_port(sousvide_port: Option<u16>, port: Option<&str>) -> Option<u16> {
	match (sousvide_port, port) {
		(Some(port), _) => Some(port),
		(None, None | Some("")) => Some(DEFAULT_PORT),
		(None, Some(port)) => port.trim().parse::<u16>().ok().filter(|port| *port > 0),
	}
}

/// The fields of the schema the engine reads, after validation.
#[derive(Debug, Default)]
struct Fields {
	public_origin: Option<Url>,
	host: Option<String>,
	port: Option<u16>,
	trust_proxy: TrustedProxies,
	metrics_token: Option<String>,
	hsts: bool,
	hsts_max_age: u64,
	hsts_include_subdomains: bool,
	http_redirect_port: Option<u16>,
	tls_cert_path: Option<String>,
	tls_key_path: Option<String>,
	web_port: Option<u16>,
	liveness: Liveness,
}

/// Validates and derives the configuration, warning on stderr where `config.ts` would warn.
/// Every feature the engine can take over from the Bun app, in `engine/PLAN.md`'s names. A milestone
/// that moves a feature appends its name here; `SOUSVIDE_ENGINE_FEATURES` picks a subset.
pub const ENGINE_FEATURES: &[&str] = &[
	"proxy",
	"images",
	"migrations",
	"jobs:db-maintenance",
	"jobs:session-sweep",
	"jobs:cache-prune",
	"jobs:feed-events-prune",
	// M3: the API areas the engine answers itself (`engine/src/api/areas/`). Append one per area.
	"api:hidden",
	"api:subscriptions",
	"api:library",
	"api:account",
	"api:imports",
	"api:invidious-auth",
];

/// `SOUSVIDE_ENGINE_FEATURES`: unset means every feature in [`ENGINE_FEATURES`], `none` means none,
/// otherwise a comma list of known names (for A/B benchmarks and as an escape hatch).
pub fn parse_features(value: Option<&str>) -> Result<Vec<String>, Issue> {
	let Some(value) = value.map(str::trim) else {
		return Ok(ENGINE_FEATURES
			.iter()
			.map(|&name| name.to_owned())
			.collect());
	};

	if value == "none" {
		return Ok(Vec::new());
	}

	let mut features = Vec::new();

	for name in value
		.split(',')
		.map(str::trim)
		.filter(|name| !name.is_empty())
	{
		if !ENGINE_FEATURES.contains(&name) {
			return Err(Issue::new(
				"SOUSVIDE_ENGINE_FEATURES",
				format!(
					"unknown feature \"{name}\"; known: {}",
					ENGINE_FEATURES.join(", ")
				),
			));
		}

		if !features.iter().any(|known: &String| known == name) {
			features.push(name.to_owned());
		}
	}

	Ok(features)
}

pub fn parse(env: &Env) -> Result<Config, ConfigError> {
	let (config, warnings) = parse_with_warnings(env)?;

	for warning in warnings {
		eprintln!("{warning}");
	}

	Ok(config)
}

/// [`parse`], returning the warnings instead of printing them.
pub fn parse_with_warnings(env: &Env) -> Result<(Config, Vec<String>), ConfigError> {
	let production = env
		.get("NODE_ENV")
		.is_some_and(|value| value == "production");
	let mut warnings = Vec::new();

	if let Some(renamed) = renamed_settings_message(env) {
		if production {
			return Err(ConfigError::Renamed(renamed));
		}

		warnings.push(renamed);
	}

	let fields = match validate(env) {
		Ok(fields) => fields,
		Err(issues) => {
			if production {
				return Err(ConfigError::Invalid(issues));
			}

			warnings.push(invalid_message(&issues));
			// Defaults replace the invalid values; a second failure is fatal, as `configSchema.assert` is.
			let mut valid = env.clone();

			for issue in &issues {
				valid.remove(issue.key());
			}

			validate(&valid).map_err(ConfigError::Invalid)?
		}
	};

	let port = adapter_port(fields.port, env.get("PORT").map(String::as_str)).ok_or_else(|| {
		ConfigError::Invalid(vec![Issue::new(
			"PORT",
			"Invalid input: expected a port number",
		)])
	})?;

	let web_port = fields.web_port.unwrap_or(DEFAULT_WEB_PORT);

	if web_port == port || Some(web_port) == fields.http_redirect_port {
		return Err(ConfigError::Invalid(vec![Issue::new(
			"SOUSVIDE_WEB_PORT",
			format!("must differ from the ports the engine listens on, {web_port} is taken"),
		)]));
	}

	let tls = match (fields.tls_cert_path, fields.tls_key_path) {
		(Some(cert), Some(key)) => Some(Tls {
			cert_path: cert.into(),
			key_path: key.into(),
		}),
		_ => None,
	};

	let https = tls.is_some()
		|| fields
			.public_origin
			.as_ref()
			.is_some_and(|origin| origin.scheme() == "https");

	let hsts = (https && fields.hsts).then(|| {
		format!(
			"max-age={}{}",
			fields.hsts_max_age,
			if fields.hsts_include_subdomains {
				"; includeSubDomains"
			} else {
				""
			}
		)
	});

	let adapter_host = fields.host.clone().or_else(|| env.get("HOST").cloned());
	let features = parse_features(env.get("SOUSVIDE_ENGINE_FEATURES").map(String::as_str))
		.map_err(|issue| ConfigError::Invalid(vec![issue]))?;

	Ok((
		Config {
			production,
			features,
			host: adapter_host
				.clone()
				.unwrap_or_else(|| "localhost".to_owned()),
			port,
			public_origin: fields.public_origin,
			trust_proxy: fields.trust_proxy,
			metrics_token: fields.metrics_token,
			// The redirect needs TLS (validated above); `src/start.ts` starts it only then.
			http_redirect_port: fields.http_redirect_port.filter(|_| tls.is_some()),
			tls,
			redirect_host: adapter_host.unwrap_or_else(|| "0.0.0.0".to_owned()),
			hsts,
			web_port,
			web_dir: env.get("SOUSVIDE_WEB_DIR").map(PathBuf::from),
			web_command: env
				.get("SOUSVIDE_WEB_COMMAND")
				.map_or(WebCommand::Bun, |command| {
					WebCommand::Shell(command.clone())
				}),
			liveness: fields.liveness,
		},
		warnings,
	))
}

/// Checks each field in the schema's order, then the rules across fields, which (as in `ArkType`) run
/// only once every field is valid, and stop at the first that fails.
fn validate(env: &Env) -> Result<Fields, Vec<Issue>> {
	let mut issues = Vec::new();
	let mut fields = Fields {
		hsts: true,
		hsts_max_age: DEFAULT_HSTS_MAX_AGE,
		..Fields::default()
	};

	let get = |key: &str| env.get(key).map(String::as_str);

	if let Some(value) = get("SOUSVIDE_PUBLIC_ORIGIN") {
		match Url::parse(value) {
			Ok(url) => fields.public_origin = Some(url),
			Err(_) => issues.push(Issue::new("SOUSVIDE_PUBLIC_ORIGIN", "Invalid URL")),
		}
	}

	fields.host = get("SOUSVIDE_HOST").map(str::to_owned);
	fields.port = port_field(&mut issues, "SOUSVIDE_PORT", get("SOUSVIDE_PORT"));

	if let Some(value) = get("SOUSVIDE_TRUST_PROXY") {
		let entries = env_entries(value);
		let mut valid = Vec::with_capacity(entries.len());

		for (index, entry) in entries.iter().enumerate() {
			if TrustedProxies::from_entries(&[entry]).is_ok() {
				valid.push(*entry);
			} else {
				issues.push(Issue::new(
					format!("SOUSVIDE_TRUST_PROXY.{index}"),
					"Invalid input",
				));
			}
		}

		fields.trust_proxy = TrustedProxies::from_entries(&valid).unwrap_or_default();
	}

	if let Some(value) = get("SOUSVIDE_METRICS_TOKEN") {
		// JavaScript counts UTF-16 code units
		if value.encode_utf16().count() >= 32 {
			fields.metrics_token = Some(value.to_owned());
		} else {
			issues.push(Issue::new(
				"SOUSVIDE_METRICS_TOKEN",
				"Too small: expected string to have >=32 characters",
			));
		}
	}

	if let Some(on) = choice(
		&mut issues,
		"SOUSVIDE_HSTS",
		get("SOUSVIDE_HSTS"),
		["on", "off"],
	) {
		fields.hsts = on;
	}

	if let Some(value) = get("SOUSVIDE_HSTS_MAX_AGE") {
		match integer(value) {
			Ok(age) if age >= 0 => fields.hsts_max_age = age.unsigned_abs(),
			Ok(_) => issues.push(Issue::new(
				"SOUSVIDE_HSTS_MAX_AGE",
				"Too small: expected number to be >=0",
			)),
			Err(message) => issues.push(Issue::new(
				"SOUSVIDE_HSTS_MAX_AGE",
				message.for_key("SOUSVIDE_HSTS_MAX_AGE"),
			)),
		}
	}

	if let Some(include) = choice(
		&mut issues,
		"SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS",
		get("SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS"),
		["true", "false"],
	) {
		fields.hsts_include_subdomains = include;
	}

	fields.http_redirect_port = port_field(
		&mut issues,
		"SOUSVIDE_HTTP_REDIRECT_PORT",
		get("SOUSVIDE_HTTP_REDIRECT_PORT"),
	);
	fields.tls_cert_path = path_field(
		&mut issues,
		"SOUSVIDE_TLS_CERT_PATH",
		get("SOUSVIDE_TLS_CERT_PATH"),
	);
	fields.tls_key_path = path_field(
		&mut issues,
		"SOUSVIDE_TLS_KEY_PATH",
		get("SOUSVIDE_TLS_KEY_PATH"),
	);
	// The engine's own setting, after the schema's
	fields.web_port = port_field(&mut issues, "SOUSVIDE_WEB_PORT", get("SOUSVIDE_WEB_PORT"));
	web_fields(&mut issues, env, &mut fields);

	if !issues.is_empty() {
		return Err(issues);
	}

	if let Some(issue) = cross_field_issue(&fields) {
		return Err(vec![issue]);
	}

	Ok(fields)
}

/// The engine's own settings for the hung-child watchdog.
fn web_fields(issues: &mut Vec<Issue>, env: &Env, fields: &mut Fields) {
	let get = |key: &str| env.get(key).map(String::as_str);

	let liveness = Liveness::default();
	let interval = millis_field(
		issues,
		"SOUSVIDE_WEB_LIVENESS_INTERVAL_MS",
		get("SOUSVIDE_WEB_LIVENESS_INTERVAL_MS"),
		0,
	);
	let timeout = millis_field(
		issues,
		"SOUSVIDE_WEB_LIVENESS_TIMEOUT_MS",
		get("SOUSVIDE_WEB_LIVENESS_TIMEOUT_MS"),
		1,
	);
	let failures = millis_field(
		issues,
		"SOUSVIDE_WEB_LIVENESS_FAILURES",
		get("SOUSVIDE_WEB_LIVENESS_FAILURES"),
		1,
	);
	fields.liveness = Liveness {
		interval: interval.map_or(liveness.interval, |ms| {
			(ms > 0).then(|| Duration::from_millis(ms))
		}),
		timeout: timeout.map_or(liveness.timeout, Duration::from_millis),
		failures: failures.map_or(liveness.failures, |n| u32::try_from(n).unwrap_or(u32::MAX)),
	};
}

fn cross_field_issue(fields: &Fields) -> Option<Issue> {
	if fields.tls_cert_path.is_some() != fields.tls_key_path.is_some() {
		return Some(Issue::new(
			if fields.tls_cert_path.is_none() {
				"SOUSVIDE_TLS_KEY_PATH"
			} else {
				"SOUSVIDE_TLS_CERT_PATH"
			},
			"SOUSVIDE_TLS_CERT_PATH and SOUSVIDE_TLS_KEY_PATH set together or not at all",
		));
	}

	let redirect = fields.http_redirect_port?;

	if fields.tls_cert_path.is_none() {
		return Some(Issue::new(
			"SOUSVIDE_HTTP_REDIRECT_PORT",
			"SOUSVIDE_TLS_CERT_PATH and SOUSVIDE_TLS_KEY_PATH to be set",
		));
	}

	if fields
		.public_origin
		.as_ref()
		.is_none_or(|origin| origin.scheme() != "https")
	{
		return Some(Issue::new(
			"SOUSVIDE_HTTP_REDIRECT_PORT",
			"SOUSVIDE_PUBLIC_ORIGIN to be set with an https: protocol",
		));
	}

	(fields.port == Some(redirect)).then(|| {
		Issue::new(
			"SOUSVIDE_HTTP_REDIRECT_PORT",
			"SOUSVIDE_HTTP_REDIRECT_PORT to differ from SOUSVIDE_PORT",
		)
	})
}

/// Why `string.integer.parse` rejected a value.
enum IntegerError {
	NotWellFormed,
	Unsafe,
}

impl IntegerError {
	fn for_key(&self, key: &str) -> String {
		match self {
			Self::NotWellFormed => format!("{key} must be a well-formed integer string"),
			Self::Unsafe => {
				"an integer in the range Number.MIN_SAFE_INTEGER to Number.MAX_SAFE_INTEGER"
					.to_owned()
			}
		}
	}
}

const MAX_SAFE_INTEGER: i64 = (1 << 53) - 1;

/// `ArkType`'s `string.integer.parse`: `0` or an optional `-` and digits without a leading zero, within
/// JavaScript's safe integers.
fn integer(value: &str) -> Result<i64, IntegerError> {
	let digits = value.strip_prefix('-').unwrap_or(value);
	let well_formed = value == "0"
		|| (!digits.is_empty()
			&& !digits.starts_with('0')
			&& digits.bytes().all(|byte| byte.is_ascii_digit()));

	if !well_formed {
		return Err(IntegerError::NotWellFormed);
	}

	value
		.parse::<i64>()
		.ok()
		.filter(|number| number.abs() <= MAX_SAFE_INTEGER)
		.ok_or(IntegerError::Unsafe)
}

/// `string.integer.parse` into `1 <= number.integer <= 65535`.
fn port_field(issues: &mut Vec<Issue>, key: &str, value: Option<&str>) -> Option<u16> {
	let value = value?;

	match integer(value) {
		Ok(number) if number < 1 => {
			issues.push(Issue::new(key, "Too small: expected number to be >=1"));
			None
		}
		Ok(number) => {
			let port = u16::try_from(number).ok();

			if port.is_none() {
				issues.push(Issue::new(key, "Too big: expected number to be <=65535"));
			}

			port
		}
		Err(error) => {
			issues.push(Issue::new(key, error.for_key(key)));
			None
		}
	}
}

/// `string.integer.parse` into a whole number `>= min` (milliseconds or a count).
fn millis_field(issues: &mut Vec<Issue>, key: &str, value: Option<&str>, min: u64) -> Option<u64> {
	let value = value?;

	match integer(value) {
		Ok(number) => match u64::try_from(number) {
			Ok(number) if number >= min => Some(number),
			_ => {
				issues.push(Issue::new(
					key,
					format!("Too small: expected number to be >={min}"),
				));
				None
			}
		},
		Err(error) => {
			issues.push(Issue::new(key, error.for_key(key)));
			None
		}
	}
}

/// A non-empty path without NUL.
fn path_field(issues: &mut Vec<Issue>, key: &str, value: Option<&str>) -> Option<String> {
	let value = value?;

	if value.contains('\0') {
		issues.push(Issue::new(key, "Must not contain NUL"));
		return None;
	}

	Some(value.to_owned())
}

/// One of two options; `Some(true)` for the first.
fn choice(
	issues: &mut Vec<Issue>,
	key: &str,
	value: Option<&str>,
	options: [&str; 2],
) -> Option<bool> {
	let value = value?;

	if value == options[0] || value == options[1] {
		return Some(value == options[0]);
	}

	issues.push(Issue::new(
		key,
		format!(
			"Invalid option: expected one of \"{}\"|\"{}\"",
			options[0], options[1]
		),
	));
	None
}

#[cfg(test)]
mod tests {
	use super::*;

	fn env(pairs: &[(&str, &str)]) -> Env {
		snapshot(
			pairs
				.iter()
				.map(|(key, value)| ((*key).to_owned(), (*value).to_owned())),
		)
	}

	fn production(pairs: &[(&str, &str)]) -> Result<Config, ConfigError> {
		let mut values = env(pairs);
		values.insert("NODE_ENV".to_owned(), "production".to_owned());
		parse_with_warnings(&values).map(|(config, _)| config)
	}

	fn error(pairs: &[(&str, &str)]) -> String {
		match production(pairs) {
			Ok(_) => "OK".to_owned(),
			Err(error) => error.to_string(),
		}
	}

	#[test]
	fn defaults() {
		let (config, warnings) = parse_with_warnings(&Env::new()).unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(warnings, Vec::<String>::new());
		assert_eq!(config.port, 7676);
		assert_eq!(config.host, "localhost");
		assert_eq!(config.redirect_host, "0.0.0.0");
		assert_eq!(config.web_port, 7677);
		assert_eq!(config.hsts, None);
		assert_eq!(config.web_command, WebCommand::Bun);
		assert_eq!(config.liveness, Liveness::default());
	}

	#[test]
	fn liveness() {
		let (config, _) = parse_with_warnings(&env(&[
			("SOUSVIDE_WEB_LIVENESS_INTERVAL_MS", "250"),
			("SOUSVIDE_WEB_LIVENESS_TIMEOUT_MS", "100"),
			("SOUSVIDE_WEB_LIVENESS_FAILURES", "4"),
		]))
		.unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(
			config.liveness,
			Liveness {
				interval: Some(Duration::from_millis(250)),
				timeout: Duration::from_millis(100),
				failures: 4,
			}
		);

		let (config, _) = parse_with_warnings(&env(&[("SOUSVIDE_WEB_LIVENESS_INTERVAL_MS", "0")]))
			.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(config.liveness.interval, None);

		assert_eq!(
			error(&[
				("NODE_ENV", "production"),
				("SOUSVIDE_WEB_LIVENESS_TIMEOUT_MS", "0"),
				("SOUSVIDE_WEB_LIVENESS_FAILURES", "x"),
			]),
			"Invalid configuration:\nSOUSVIDE_WEB_LIVENESS_TIMEOUT_MS: Too small: expected number to be >=1\nSOUSVIDE_WEB_LIVENESS_FAILURES: SOUSVIDE_WEB_LIVENESS_FAILURES must be a well-formed integer string"
		);
	}

	// The messages below are what `parseConfig` prints for the same input (checked with Bun).
	#[test]
	fn integer_messages_match_config_ts() {
		for (value, message) in [
			(
				"abc",
				"SOUSVIDE_PORT: SOUSVIDE_PORT must be a well-formed integer string",
			),
			("0", "SOUSVIDE_PORT: Too small: expected number to be >=1"),
			(
				"70000",
				"SOUSVIDE_PORT: Too big: expected number to be <=65535",
			),
			(
				"1.5",
				"SOUSVIDE_PORT: SOUSVIDE_PORT must be a well-formed integer string",
			),
			("-3", "SOUSVIDE_PORT: Too small: expected number to be >=1"),
			(
				"007",
				"SOUSVIDE_PORT: SOUSVIDE_PORT must be a well-formed integer string",
			),
			(
				"+5",
				"SOUSVIDE_PORT: SOUSVIDE_PORT must be a well-formed integer string",
			),
			(
				" 5",
				"SOUSVIDE_PORT: SOUSVIDE_PORT must be a well-formed integer string",
			),
			(
				"-0",
				"SOUSVIDE_PORT: SOUSVIDE_PORT must be a well-formed integer string",
			),
		] {
			assert_eq!(
				error(&[("SOUSVIDE_PORT", value)]),
				format!("Invalid configuration:\n{message}"),
				"{value}"
			);
		}

		assert_eq!(
			error(&[("SOUSVIDE_HSTS_MAX_AGE", "-1")]),
			"Invalid configuration:\nSOUSVIDE_HSTS_MAX_AGE: Too small: expected number to be >=0"
		);
		assert_eq!(
			error(&[("SOUSVIDE_HSTS_MAX_AGE", "99999999999999999999")]),
			"Invalid configuration:\nSOUSVIDE_HSTS_MAX_AGE: an integer in the range Number.MIN_SAFE_INTEGER to Number.MAX_SAFE_INTEGER"
		);
	}

	#[test]
	fn field_messages_match_config_ts() {
		assert_eq!(
			error(&[("SOUSVIDE_PUBLIC_ORIGIN", "nope")]),
			"Invalid configuration:\nSOUSVIDE_PUBLIC_ORIGIN: Invalid URL"
		);
		assert_eq!(
			error(&[("SOUSVIDE_PUBLIC_ORIGIN", "http://[::1")]),
			"Invalid configuration:\nSOUSVIDE_PUBLIC_ORIGIN: Invalid URL"
		);
		assert_eq!(error(&[("SOUSVIDE_PUBLIC_ORIGIN", "foo:bar")]), "OK");
		assert_eq!(
			error(&[("SOUSVIDE_TRUST_PROXY", "1.2.3.4,bad,10.0.0.0/33")]),
			"Invalid configuration:\nSOUSVIDE_TRUST_PROXY.1: Invalid input\nSOUSVIDE_TRUST_PROXY.2: Invalid input"
		);
		assert_eq!(
			error(&[("SOUSVIDE_TRUST_PROXY", "1.2.3.4/")]),
			"Invalid configuration:\nSOUSVIDE_TRUST_PROXY.0: Invalid input"
		);
		assert_eq!(error(&[("SOUSVIDE_TRUST_PROXY", " , ")]), "OK");
		assert_eq!(error(&[("SOUSVIDE_TRUST_PROXY", "::ffff:1.2.3.4")]), "OK");
		assert_eq!(
			error(&[("SOUSVIDE_METRICS_TOKEN", "short")]),
			"Invalid configuration:\nSOUSVIDE_METRICS_TOKEN: Too small: expected string to have >=32 characters"
		);
		assert_eq!(
			error(&[("SOUSVIDE_HSTS", "yes")]),
			"Invalid configuration:\nSOUSVIDE_HSTS: Invalid option: expected one of \"on\"|\"off\""
		);
		assert_eq!(
			error(&[("SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS", "1")]),
			"Invalid configuration:\nSOUSVIDE_HSTS_INCLUDE_SUBDOMAINS: Invalid option: expected one of \"true\"|\"false\""
		);
		assert_eq!(
			error(&[
				("SOUSVIDE_TLS_KEY_PATH", "a\0b"),
				("SOUSVIDE_TLS_CERT_PATH", "/c")
			]),
			"Invalid configuration:\nSOUSVIDE_TLS_KEY_PATH: Must not contain NUL"
		);
		// Several fields, in the schema's order rather than the environment's
		assert_eq!(
			error(&[
				("SOUSVIDE_HSTS", "x"),
				("SOUSVIDE_PORT", "x"),
				("SOUSVIDE_PUBLIC_ORIGIN", "y"),
			]),
			"Invalid configuration:\nSOUSVIDE_PUBLIC_ORIGIN: Invalid URL\nSOUSVIDE_PORT: SOUSVIDE_PORT must be a well-formed integer string\nSOUSVIDE_HSTS: Invalid option: expected one of \"on\"|\"off\""
		);
	}

	#[test]
	fn cross_field_messages_match_config_ts() {
		assert_eq!(
			error(&[("SOUSVIDE_HTTP_REDIRECT_PORT", "80")]),
			"Invalid configuration:\nSOUSVIDE_HTTP_REDIRECT_PORT: SOUSVIDE_TLS_CERT_PATH and SOUSVIDE_TLS_KEY_PATH to be set"
		);
		assert_eq!(
			error(&[("SOUSVIDE_TLS_CERT_PATH", "/a")]),
			"Invalid configuration:\nSOUSVIDE_TLS_CERT_PATH: SOUSVIDE_TLS_CERT_PATH and SOUSVIDE_TLS_KEY_PATH set together or not at all"
		);
		assert_eq!(
			error(&[("SOUSVIDE_TLS_KEY_PATH", "/a")]),
			"Invalid configuration:\nSOUSVIDE_TLS_KEY_PATH: SOUSVIDE_TLS_CERT_PATH and SOUSVIDE_TLS_KEY_PATH set together or not at all"
		);
		let tls = [
			("SOUSVIDE_TLS_CERT_PATH", "/a"),
			("SOUSVIDE_TLS_KEY_PATH", "/b"),
		];
		assert_eq!(
			error(&[tls[0], tls[1], ("SOUSVIDE_HTTP_REDIRECT_PORT", "80")]),
			"Invalid configuration:\nSOUSVIDE_HTTP_REDIRECT_PORT: SOUSVIDE_PUBLIC_ORIGIN to be set with an https: protocol"
		);
		assert_eq!(
			error(&[
				tls[0],
				tls[1],
				("SOUSVIDE_HTTP_REDIRECT_PORT", "80"),
				("SOUSVIDE_PUBLIC_ORIGIN", "http://x.test"),
			]),
			"Invalid configuration:\nSOUSVIDE_HTTP_REDIRECT_PORT: SOUSVIDE_PUBLIC_ORIGIN to be set with an https: protocol"
		);
		assert_eq!(
			error(&[
				tls[0],
				tls[1],
				("SOUSVIDE_HTTP_REDIRECT_PORT", "80"),
				("SOUSVIDE_PUBLIC_ORIGIN", "https://x.test"),
				("SOUSVIDE_PORT", "80"),
			]),
			"Invalid configuration:\nSOUSVIDE_HTTP_REDIRECT_PORT: SOUSVIDE_HTTP_REDIRECT_PORT to differ from SOUSVIDE_PORT"
		);
		// A field error hides the rules across fields
		assert_eq!(
			error(&[
				("SOUSVIDE_HTTP_REDIRECT_PORT", "80"),
				("SOUSVIDE_HSTS", "x")
			]),
			"Invalid configuration:\nSOUSVIDE_HSTS: Invalid option: expected one of \"on\"|\"off\""
		);
	}

	#[test]
	fn renamed_settings() {
		assert_eq!(
			error(&[("PUBLIC_ORIGIN", "https://x")]),
			"Renamed settings, set them under their new names:\nPUBLIC_ORIGIN is now SOUSVIDE_PUBLIC_ORIGIN"
		);
		assert_eq!(error(&[("HOST", "0.0.0.0"), ("PORT", "7676")]), "OK");
		assert_eq!(
			error(&[("PORT", "8080"), ("SOUSVIDE_PORT", "7676")]),
			"Renamed settings, set them under their new names:\nPORT is now SOUSVIDE_PORT"
		);
	}

	#[test]
	fn development_warns_and_falls_back_to_defaults() {
		let values = env(&[
			("SOUSVIDE_PUBLIC_ORIGIN", "not a URL"),
			("SOUSVIDE_TRUST_PROXY", "10.0.0.0/33"),
			("SOUSVIDE_HSTS", "maybe"),
			("SOUSVIDE_PORT", "8080"),
		]);
		let (config, warnings) = parse_with_warnings(&values).unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(config.public_origin, None);
		assert!(config.trust_proxy.is_empty());
		assert_eq!(config.port, 8080);
		assert_eq!(warnings.len(), 1);
		assert!(warnings[0].starts_with("Invalid configuration:\n"));
	}

	#[test]
	fn empty_values_and_kubernetes_links_count_as_unset() {
		let values = env(&[
			("SOUSVIDE_PORT", "tcp://10.96.0.12:7676"),
			("SOUSVIDE_HSTS", ""),
		]);

		assert!(values.is_empty());
		assert_eq!(env(&[("SOUSVIDE_PORT", "8080")]).len(), 1);
	}

	#[test]
	fn adapter_port_matches_http_redirect_ts() {
		assert_eq!(adapter_port(Some(8443), None), Some(8443));
		assert_eq!(adapter_port(Some(8443), Some("9000")), Some(8443));
		assert_eq!(adapter_port(None, Some("8443")), Some(8443));
		assert_eq!(adapter_port(None, None), Some(7676));
		assert_eq!(adapter_port(None, Some("")), Some(7676));
		assert_eq!(adapter_port(None, Some("nope")), None);
	}

	#[test]
	fn port_falls_back_to_port_and_host_to_host() {
		let config = production(&[("PORT", "9000"), ("HOST", "127.0.0.1")])
			.unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(config.port, 9000);
		assert_eq!(config.host, "127.0.0.1");
		assert_eq!(config.redirect_host, "127.0.0.1");
	}

	#[test]
	fn https_and_hsts() {
		let plain = production(&[("SOUSVIDE_PUBLIC_ORIGIN", "http://x.test")])
			.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(plain.hsts, None);

		let proxied = production(&[("SOUSVIDE_PUBLIC_ORIGIN", "https://x.test")])
			.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(proxied.hsts.as_deref(), Some("max-age=31536000"));

		let tls = production(&[
			("SOUSVIDE_TLS_CERT_PATH", "/a"),
			("SOUSVIDE_TLS_KEY_PATH", "/b"),
			("SOUSVIDE_HSTS_MAX_AGE", "600"),
			("SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS", "true"),
		])
		.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(tls.hsts.as_deref(), Some("max-age=600; includeSubDomains"));

		let off = production(&[
			("SOUSVIDE_PUBLIC_ORIGIN", "https://x.test"),
			("SOUSVIDE_HSTS", "off"),
		])
		.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(off.hsts, None);
	}

	#[test]
	fn web_port_must_differ_from_the_public_ports() {
		assert_eq!(
			error(&[("SOUSVIDE_WEB_PORT", "7676")]),
			"Invalid configuration:\nSOUSVIDE_WEB_PORT: must differ from the ports the engine listens on, 7676 is taken"
		);
		assert_eq!(
			error(&[("SOUSVIDE_WEB_PORT", "0")]),
			"Invalid configuration:\nSOUSVIDE_WEB_PORT: Too small: expected number to be >=1"
		);
		let config = production(&[("SOUSVIDE_WEB_PORT", "9001")]).unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(config.web_port, 9001);
	}
}

#[cfg(test)]
mod feature_tests {
	use super::{ENGINE_FEATURES, parse_features};

	#[test]
	fn unset_means_every_feature_and_none_means_none() {
		assert_eq!(
			parse_features(None).ok().map(|f| f.len()),
			Some(ENGINE_FEATURES.len())
		);
		assert_eq!(parse_features(Some("none")).ok(), Some(Vec::new()));
		assert_eq!(parse_features(Some(" , ")).ok(), Some(Vec::new()));
	}

	#[test]
	fn unknown_features_are_rejected() {
		assert!(parse_features(Some("teleport")).is_err());
	}
}
