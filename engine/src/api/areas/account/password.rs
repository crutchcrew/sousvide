//! Passwords: argon2id as `Bun.password` hashes and verifies them (`server/password-work.ts`), the
//! bounded work queue in front of it, and the policy of `server/password-policy.ts`.
//!
//! - **Format.** `Bun.password.hash` writes `$argon2id$v=19$m=65536,t=2,p=1$<salt>$<hash>` with a
//!   32-byte salt and a 32-byte hash. [`hash`] writes the same, from the OS random source, so Bun
//!   verifies the engine's hashes and the engine verifies Bun's (the tests check both directions).
//!   A stored hash in another format (Bun also verifies bcrypt) is [`verifiable`]'s `false`: the
//!   route hands the request to Bun before it spends anything.
//! - **Work queue.** Each run holds 64 MiB. `SOUSVIDE_PASSWORD_CONCURRENCY` runs at once (2 by
//!   default) and 32 more wait in order; past that a run is refused at once ([`Busy`], the 503
//!   `SERVER_BUSY`). The queue is per process, as Bun's is, so with both processes answering
//!   password routes the peak is twice one process's (documented in `engine/README.md`).
//! - **Blocking.** Hashing and verifying run on the blocking pool, holding their queue slot until
//!   the work itself ends, even when the client has gone.
//! - **Timing.** A sign-in for a username that doesn't exist verifies against [`dummy_hash`], so
//!   it takes as long as a wrong password.

use std::collections::HashSet;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};

use argon2::password_hash::{PasswordHash, PasswordHasher as _, PasswordVerifier as _, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use tokio::sync::Semaphore;

/// `Bun.password`'s argon2id cost: 64 MiB, two passes, one lane, a 32-byte hash.
const MEMORY_KIB: u32 = 65_536;
const PASSES: u32 = 2;
const LANES: u32 = 1;
const OUTPUT_BYTES: usize = 32;
const SALT_BYTES: usize = 32;

/// Runs that may wait for a slot before the queue refuses (`DEFAULT_MAX_WAITING`).
const MAX_WAITING: usize = 32;

/// `PASSWORD_BUSY_RETRY_AFTER`: seconds a refused client is told to wait.
pub const BUSY_RETRY_AFTER: u64 = 2;

/// The queue was full.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Busy;

/// A copy of the common-password list the app ships (`server/common-passwords.txt`), kept beside
/// the code so the engine builds from `engine/` alone (the Docker build copies only that). A test
/// fails when the two differ.
const COMMON_PASSWORDS: &str = include_str!("common-passwords.txt");

fn argon2() -> Option<Argon2<'static>> {
	let params = Params::new(MEMORY_KIB, PASSES, LANES, Some(OUTPUT_BYTES)).ok()?;

	Some(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
}

/// `Bun.password.hash(plain)`. `None` only when the OS random source fails.
#[must_use]
pub fn hash(plain: &str) -> Option<String> {
	let mut salt = [0_u8; SALT_BYTES];
	getrandom::fill(&mut salt).ok()?;
	let salt = SaltString::encode_b64(&salt).ok()?;

	argon2()?
		.hash_password(plain.as_bytes(), &salt)
		.ok()
		.map(|hash| hash.to_string())
}

/// Whether [`verify`] can check `stored` as Bun would: an argon2 PHC string. Bun also verifies
/// bcrypt; a route hands such an account to Bun.
#[must_use]
pub fn verifiable(stored: &str) -> bool {
	stored.starts_with("$argon2")
		&& PasswordHash::new(stored).is_ok_and(|parsed| {
			Algorithm::try_from(parsed.algorithm).is_ok()
				&& parsed.salt.is_some()
				&& parsed.hash.is_some()
		})
}

/// `Bun.password.verify(plain, stored)` for an argon2 hash, with the hash's own parameters. The
/// comparison is constant-time.
#[must_use]
pub fn verify(plain: &str, stored: &str) -> bool {
	PasswordHash::new(stored).is_ok_and(|parsed| {
		Argon2::default()
			.verify_password(plain.as_bytes(), &parsed)
			.is_ok()
	})
}

/// The hash of `'dummy-password'`, made once, that a sign-in for an unknown username verifies
/// against.
pub fn dummy_hash() -> &'static str {
	static DUMMY: OnceLock<String> = OnceLock::new();

	DUMMY.get_or_init(|| hash("dummy-password").unwrap_or_default())
}

/// Makes [`dummy_hash`] on a thread of its own, so the first sign-in doesn't pay for it.
pub fn warm_dummy_hash() {
	std::thread::spawn(|| {
		let _ = dummy_hash();
	});
}

/// The bounded queue in front of argon2 (`createPasswordWork`).
pub struct PasswordWork {
	slots: Arc<Semaphore>,
	waiting: AtomicUsize,
}

impl PasswordWork {
	fn new(concurrency: usize) -> Self {
		Self {
			slots: Arc::new(Semaphore::new(concurrency.max(1))),
			waiting: AtomicUsize::new(0),
		}
	}

	/// Runs `task` on the blocking pool once a slot is free, or refuses at once when
	/// [`MAX_WAITING`] runs already wait.
	pub async fn run<T: Send + 'static>(
		&self,
		task: impl FnOnce() -> T + Send + 'static,
	) -> Result<T, Busy> {
		let permit = if let Ok(permit) = Arc::clone(&self.slots).try_acquire_owned() {
			permit
		} else {
			let waiting = Waiting::enter(&self.waiting).ok_or(Busy)?;
			let permit = Arc::clone(&self.slots).acquire_owned().await;
			drop(waiting);
			permit.map_err(|_| Busy)?
		};

		// The slot is released when the work ends, not when the request does
		tokio::task::spawn_blocking(move || {
			let result = task();
			drop(permit);
			result
		})
		.await
		.map_err(|_| Busy)
	}
}

/// One run in the waiting room, counted for as long as the guard lives: a request dropped while it
/// waits (the client left) gives its place back, as one that got its slot does.
struct Waiting<'a>(&'a AtomicUsize);

impl<'a> Waiting<'a> {
	/// Takes a place, or `None` when [`MAX_WAITING`] runs already wait.
	fn enter(count: &'a AtomicUsize) -> Option<Self> {
		let waiting = Self(count);

		// On refusal the guard is dropped here, which gives the place back
		(count.fetch_add(1, Ordering::SeqCst) < MAX_WAITING).then_some(waiting)
	}
}

impl Drop for Waiting<'_> {
	fn drop(&mut self) {
		self.0.fetch_sub(1, Ordering::SeqCst);
	}
}

/// `SOUSVIDE_PASSWORD_CONCURRENCY` (an integer above 0; 2 when unset or empty), read once.
pub fn work() -> &'static PasswordWork {
	static WORK: OnceLock<PasswordWork> = OnceLock::new();

	WORK.get_or_init(|| {
		let concurrency = std::env::var("SOUSVIDE_PASSWORD_CONCURRENCY")
			.ok()
			.and_then(|value| value.parse::<usize>().ok())
			.filter(|value| *value > 0)
			.unwrap_or(2);

		PasswordWork::new(concurrency)
	})
}

/// `hashPassword(plain)` through the queue. `Ok(None)`: the random source failed.
pub async fn hash_queued(plain: String) -> Result<Option<String>, Busy> {
	work().run(move || hash(&plain)).await
}

/// `verifyPassword(plain, stored)` through the queue.
pub async fn verify_queued(plain: String, stored: String) -> Result<bool, Busy> {
	work().run(move || verify(&plain, &stored)).await
}

/// A rule of the password policy (`PasswordError`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PolicyError {
	TooShort,
	TooLong,
	IsUsername,
	TooCommon,
}

impl PolicyError {
	/// The code (`PASSWORD_TOO_SHORT` …).
	#[must_use]
	pub fn code(self) -> &'static str {
		match self {
			Self::TooShort => "PASSWORD_TOO_SHORT",
			Self::TooLong => "PASSWORD_TOO_LONG",
			Self::IsUsername => "PASSWORD_IS_USERNAME",
			Self::TooCommon => "PASSWORD_TOO_COMMON",
		}
	}

	/// `PASSWORD_MESSAGES`: the account routes' wording.
	#[must_use]
	pub fn message(self) -> &'static str {
		match self {
			Self::TooShort => "Password must be at least 8 characters",
			Self::TooLong => "Password must be at most 128 characters",
			Self::IsUsername => "Password must not be your username",
			Self::TooCommon => "Password is too common. Choose another",
		}
	}

	/// `SIGNUP_ERRORS`: the registration route's wording.
	#[must_use]
	pub fn signup_message(self) -> &'static str {
		match self {
			Self::TooShort => "Password must be at least 8 characters.",
			Self::TooLong => "Password is too long.",
			Self::IsUsername => "Password must not be your username.",
			Self::TooCommon => "That password is too common. Choose another.",
		}
	}
}

fn common_passwords() -> &'static HashSet<String> {
	static COMMON: OnceLock<HashSet<String>> = OnceLock::new();

	COMMON.get_or_init(|| {
		COMMON_PASSWORDS
			.split('\n')
			.map(|line| line.trim().to_ascii_lowercase())
			.filter(|line| !line.is_empty() && !line.starts_with('#'))
			.collect()
	})
}

/// `checkPassword(password, username)` for an ASCII password and username (the routes hand
/// anything else to Bun, whose grapheme count and case folding are Unicode's). In ASCII only
/// `\r\n` joins two characters into one grapheme.
#[must_use]
pub fn check(password: &str, username: &str) -> Option<PolicyError> {
	debug_assert!(password.is_ascii() && username.is_ascii());

	if password.len() > 128 * 4 {
		return Some(PolicyError::TooLong);
	}

	let graphemes = password.len() - password.matches("\r\n").count();

	if graphemes < 8 {
		return Some(PolicyError::TooShort);
	}

	if graphemes > 128 {
		return Some(PolicyError::TooLong);
	}

	let lower = password.to_ascii_lowercase();

	if lower == username.trim().to_ascii_lowercase() {
		return Some(PolicyError::IsUsername);
	}

	common_passwords()
		.contains(&lower)
		.then_some(PolicyError::TooCommon)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn the_common_passwords_are_the_apps() {
		let apps = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
			.join("../packages/app/src/server/common-passwords.txt");
		let apps = std::fs::read_to_string(apps).unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(
			COMMON_PASSWORDS, apps,
			"copy packages/app/src/server/common-passwords.txt over engine/src/api/areas/account/common-passwords.txt"
		);
	}

	/// Made by Bun 1.4.5: `await Bun.password.hash('correct horse battery staple')`.
	const BUN_HASH: &str = "$argon2id$v=19$m=65536,t=2,p=1$/3wSacPub2mC2sR49k5NSZj3TeEHWL7eXY2RxH5tTfU$vzPNS468Xw8Q4IbJWIiSo2of2V+bAHKQb6NNFfXGI3U";

	#[test]
	fn verifies_bun_s_hashes() {
		assert!(verifiable(BUN_HASH));
		assert!(verify("correct horse battery staple", BUN_HASH));
		assert!(!verify("correct horse battery stapler", BUN_HASH));
	}

	#[test]
	fn hashes_in_bun_s_format() {
		let made = hash("correct horse battery staple").unwrap_or_else(|| panic!("hashes"));
		let (head, rest) = made.split_at("$argon2id$v=19$m=65536,t=2,p=1$".len());
		assert_eq!(head, "$argon2id$v=19$m=65536,t=2,p=1$");
		let (salt, output) = rest.split_once('$').unwrap_or_else(|| panic!("{made}"));
		assert_eq!((salt.len(), output.len()), (43, 43));
		assert!(verify("correct horse battery staple", &made));
		assert_ne!(Some(made), hash("correct horse battery staple"));
	}

	#[test]
	fn other_formats_go_to_bun() {
		assert!(!verifiable(
			"$2b$10$abcdefghijklmnopqrstuuJ1lBn8GgXo5O2e1Wcq9b0cS5tO2bN2"
		));
		assert!(!verifiable("$argon2id$v=19$m=65536"));
		assert!(!verifiable(""));
	}

	#[test]
	fn applies_the_policy_in_order() {
		assert_eq!(check("short", "alice"), Some(PolicyError::TooShort));
		assert_eq!(check("a\r\nbcdef", "alice"), Some(PolicyError::TooShort));
		assert_eq!(check("a\r\nbcdefg", "alice"), None);
		assert_eq!(check(&"x".repeat(129), "alice"), Some(PolicyError::TooLong));
		assert_eq!(check(&"x".repeat(513), "alice"), Some(PolicyError::TooLong));
		assert_eq!(
			check("AliceAlice", " alicealice "),
			Some(PolicyError::IsUsername)
		);
		assert_eq!(check("PASSWORD", "alice"), Some(PolicyError::TooCommon));
		assert_eq!(check("tr0ub4dor&3x", "alice"), None);
	}

	#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
	async fn the_queue_refuses_past_its_waiting_room() {
		let work = Arc::new(PasswordWork::new(1));
		let (release, gate) = std::sync::mpsc::channel::<()>();
		let gate = Arc::new(std::sync::Mutex::new(gate));
		let mut running = Vec::new();

		for _ in 0..=MAX_WAITING {
			let work = Arc::clone(&work);
			let gate = Arc::clone(&gate);
			running.push(tokio::spawn(async move {
				work.run(move || {
					let _ = gate.lock().map(|gate| gate.recv());
				})
				.await
			}));
		}

		while work.waiting.load(Ordering::SeqCst) < MAX_WAITING {
			tokio::task::yield_now().await;
		}

		assert_eq!(work.run(|| ()).await, Err(Busy));

		for _ in 0..=MAX_WAITING {
			let _ = release.send(());
		}

		for task in running {
			assert_eq!(task.await.ok(), Some(Ok(())));
		}
	}

	/// Polls `future` once.
	fn poll_once<F: Future + Unpin>(future: &mut F) -> std::task::Poll<F::Output> {
		let mut context = std::task::Context::from_waker(std::task::Waker::noop());

		std::pin::Pin::new(future).poll(&mut context)
	}

	#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
	async fn a_waiter_that_leaves_gives_its_place_back() {
		let work = Arc::new(PasswordWork::new(2));
		let (release, gate) = std::sync::mpsc::channel::<()>();
		let gate = Arc::new(std::sync::Mutex::new(gate));
		let mut holding = Vec::new();

		// Both slots held
		for _ in 0..2 {
			let work = Arc::clone(&work);
			let gate = Arc::clone(&gate);
			holding.push(tokio::spawn(async move {
				work.run(move || {
					let _ = gate.lock().map(|gate| gate.recv());
				})
				.await
			}));
		}

		while work.slots.available_permits() > 0 {
			tokio::task::yield_now().await;
		}

		// A full waiting room whose clients all leave (an HTTP/2 reset drops the request's future)
		let mut queued: Vec<_> = (0..MAX_WAITING)
			.map(|_| Box::pin(work.run(|| ())))
			.collect();

		for run in &mut queued {
			assert!(poll_once(run).is_pending());
		}

		assert_eq!(work.waiting.load(Ordering::SeqCst), MAX_WAITING);
		drop(queued);
		assert_eq!(work.waiting.load(Ordering::SeqCst), 0);

		// The next run waits for a slot rather than being refused
		let mut next = Box::pin(work.run(|| ()));
		assert!(poll_once(&mut next).is_pending());

		for _ in 0..3 {
			let _ = release.send(());
		}

		assert_eq!(next.await, Ok(()));

		for task in holding {
			assert_eq!(task.await.ok(), Some(Ok(())));
		}
	}
}
