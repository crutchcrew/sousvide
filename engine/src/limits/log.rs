//! `logLimit` from `server/limit-log.ts`: one `[limit] 429 …` line per bucket and subject every ten
//! seconds, so a player hammering a refused segment doesn't flood the log.

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};

const WINDOW_MS: u64 = 10_000;

#[derive(Debug, Default)]
struct State {
	last_logged: HashMap<String, u64>,
	swept_at: u64,
}

/// Decides which refusals get logged. Lines go to the sink given to [`LimitLog::new`].
pub struct LimitLog {
	state: Mutex<State>,
	sink: Box<dyn Fn(&str) + Send + Sync>,
}

impl std::fmt::Debug for LimitLog {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("LimitLog").finish_non_exhaustive()
	}
}

impl LimitLog {
	/// A log that hands each line to `sink`.
	pub fn new(sink: impl Fn(&str) + Send + Sync + 'static) -> Self {
		Self {
			state: Mutex::new(State::default()),
			sink: Box::new(sink),
		}
	}

	/// Logs a refusal of `subject` by `bucket` unless the same pair was logged in the last ten
	/// seconds. Signed-out subjects are logged as `anonymous`, so no address reaches the log.
	pub fn record(&self, bucket: &str, subject: &str, retry_after: u64, now_ms: u64) {
		let key = format!("{bucket}:{subject}");

		{
			let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);

			if state
				.last_logged
				.get(&key)
				.is_some_and(|last| now_ms.saturating_sub(*last) < WINDOW_MS)
			{
				return;
			}

			if now_ms.saturating_sub(state.swept_at) >= WINDOW_MS {
				state.swept_at = now_ms;
				state
					.last_logged
					.retain(|_, time| now_ms.saturating_sub(*time) < WINDOW_MS);
			}

			state.last_logged.insert(key, now_ms);
		}

		let logged = if subject.starts_with("user:") {
			subject
		} else {
			"anonymous"
		};

		(self.sink)(&format!(
			"[limit] 429 bucket={bucket} subject={logged} retryAfter={retry_after}"
		));
	}
}
