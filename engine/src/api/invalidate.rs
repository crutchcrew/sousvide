//! Keeping Bun's in-memory caches coherent with what the engine writes.
//!
//! Bun caches some SQLite-derived data in its own memory (`engine/README.md`, "Cache coherence",
//! lists every cache). Bun clears them itself after its own writes, by calling the cache directly.
//! When the engine makes the same write, nothing in Bun knows, so the engine tells it: after the
//! handler's transaction committed and before the response leaves, it posts the [`Invalidation`]s
//! the reply carries to Bun's `POST /api/engine/invalidate` on the loopback, with the per-boot
//! secret (`X-Sousvide-Engine`, and `X-Sousvide-Probe` so Bun leaves it out of its request metrics).
//! Bun answers 204 once its caches dropped the entries.
//!
//! - **Read-your-writes.** The client gets its answer only after Bun dropped the entry, so a page
//!   or a Bun-served API call that follows sees the write.
//! - **Delivered, not best effort:** in chunks under Bun's body cap, and a chunk Bun didn't take is
//!   retried in the background for an access token's lifetime ([`super::delivery`]). The response
//!   doesn't wait for the retries.
//! - **Each kind maps to one call** that Bun's own write path already makes after the same write
//!   (`packages/app/src/server/engine-invalidate.ts`). The engine makes the database write itself,
//!   including any the TS function makes next to the cache call (`invalidateRecommendationPool`
//!   also sets `builtAt = 0`; the engine's handler does that in its transaction and sends
//!   [`Invalidation::RecommendationPool`] for the memory part only).
//!
//! The reverse direction: the engine keeps no cache of SQLite data Bun writes, except the identity
//! lookups of [`crate::auth::session_store`] (two seconds, the same bound the media and image
//! routes already have).

use serde::Serialize;

/// A cache entry Bun must drop. Serialized as `{"kind": …, …}`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Invalidation {
	/// `userCache.delete(userId)`: after a write to the user's row (profile, preferences, avatar,
	/// password, onboarding) or its deletion.
	User {
		#[serde(rename = "userId")]
		user_id: String,
	},
	/// `revoked.add(sessionId, revokedAt)`: a session family the engine revoked. Bun's access-token
	/// check reads revocations from memory only, filled at boot.
	SessionRevoked {
		#[serde(rename = "sessionId")]
		session_id: String,
		/// Milliseconds since the epoch, as written to `sessions.revokedAt`.
		#[serde(rename = "revokedAt")]
		revoked_at: i64,
	},
	/// `tokenCache.deleteToken(hash)`: one Invidious API token revoked.
	ApiToken {
		/// SHA-256 of the token, hex (`api_tokens.hash`).
		hash: String,
	},
	/// `tokenCache.deleteUser(userId)`: every API token of a user (password change, deletion).
	ApiTokensOfUser {
		#[serde(rename = "userId")]
		user_id: String,
	},
	/// `basicAuth.deleteUser(userId)`: cached Basic credentials (password change, deletion).
	BasicAuthOfUser {
		#[serde(rename = "userId")]
		user_id: String,
	},
	/// `pairings.dropApprovedBy(userId, revokedAt)`: TV pairings the user approved by the revocation
	/// (password change, deletion). The cutoff keeps a late or repeated delivery from dropping an
	/// approval made after it.
	PairingsOfUser {
		#[serde(rename = "userId")]
		user_id: String,
		/// Milliseconds since the epoch, the revocation's `revokedAt`.
		#[serde(rename = "revokedAt")]
		revoked_at: i64,
	},
	/// The memory part of `invalidateRecommendationPool(userId)`; the engine writes `builtAt = 0`.
	RecommendationPool {
		#[serde(rename = "userId")]
		user_id: String,
	},
	/// `subscriptionPools.delete(userId)`, as `warmFeeds` does after an import.
	SubscriptionPool {
		#[serde(rename = "userId")]
		user_id: String,
	},
	/// One entry of the shared `cached()` store (`forgetCached(key)`), such as
	/// `feed:live-count:<userId>`.
	Cached { key: String },
	/// The feed warm-up after an import the engine saved (`warmAfterImport`): YouTube work, so Bun
	/// runs it and its progress stays Bun's (`import_warmups`, `warmingProgress`). A cancel Bun
	/// holds from before `since` (when the import started, ms) is dropped first, as
	/// `clearPendingCancel` drops it at the start of Bun's own import. Posted on its own by
	/// `api:imports`: Bun answers 200 with the warm-up's NDJSON events, `ready` last.
	WarmFeeds {
		#[serde(rename = "userId")]
		user_id: String,
		since: i64,
	},
	/// `cancelWarming(userId)`: `DELETE /api/imports/status`.
	CancelWarming {
		#[serde(rename = "userId")]
		user_id: String,
	},
}

impl Invalidation {
	/// Whether Bun may be sent the event again after a failed attempt: every kind that drops or
	/// records state (a delete or a set, harmless twice), not the two that ask Bun to act. A late
	/// `cancel-warming` would stop a warm-up the user started after it, and `warm-feeds` would start
	/// a second one.
	#[must_use]
	pub fn retryable(&self) -> bool {
		!matches!(self, Self::WarmFeeds { .. } | Self::CancelWarming { .. })
	}
}

/// The body of `POST /api/engine/invalidate`.
#[must_use]
pub fn bun_request(invalidations: &[Invalidation]) -> String {
	#[derive(Serialize)]
	struct Body<'a> {
		events: &'a [Invalidation],
	}

	serde_json::to_string(&Body {
		events: invalidations,
	})
	.unwrap_or_default()
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn serializes_the_kinds_bun_reads() {
		assert_eq!(
			bun_request(&[
				Invalidation::User {
					user_id: "u1".to_owned()
				},
				Invalidation::SessionRevoked {
					session_id: "s1".to_owned(),
					revoked_at: 5
				},
				Invalidation::ApiToken {
					hash: "ab".to_owned()
				},
				Invalidation::PairingsOfUser {
					user_id: "u1".to_owned(),
					revoked_at: 7
				},
				Invalidation::Cached {
					key: "feed:live-count:u1".to_owned()
				},
			]),
			r#"{"events":[{"kind":"user","userId":"u1"},{"kind":"session-revoked","sessionId":"s1","revokedAt":5},{"kind":"api-token","hash":"ab"},{"kind":"pairings-of-user","userId":"u1","revokedAt":7},{"kind":"cached","key":"feed:live-count:u1"}]}"#
		);
	}
}
