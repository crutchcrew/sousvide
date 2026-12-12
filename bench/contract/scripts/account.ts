/*
 * `api:account`: `/api/account/**`, `/api/auth/{register,refresh,sessions}` and `/api/instance`.
 * Sign-ins, registrations, refresh rotation, session and token revocation, password changes, the
 * profile, preferences, avatar uploads and account deletion, with their validation, auth, CSRF and
 * limit failures. Bun-served reads after the engine's writes (`/api/feed/live-count`,
 * `/api/v1/auth/feed`, `/welcome`) prove that Bun's caches were told: a revoked session, a deleted
 * account or a revoked API token is refused by Bun at once, and a changed preference shows in SSR.
 *
 * The script signs in as seeded users 900 to 903 (password `perf-password-123`), so it never
 * changes the users other scripts act as, and registers one account of its own.
 */
import { CryptoHasher } from 'bun'

import type { Script } from '../lib/script'
import { API_TOKEN, API_TOKEN_ID, DANA } from './account/common'
import { normalise } from './account/normalise'
import { oddPreferences, oddProfile, oddRegistration, oddSignIns } from './account/odd-json'
import { avatar, deletion, instance, preferences, profile, tokens } from './account/profile'
import { reuse, reuseSetup } from './account/reuse'
import { passwordChange, refresh, registration, sessions, signIns } from './account/sessions'

/** Ten minutes before the run: an API token idle since 2023 would have expired. */
const TOKEN_AT = Date.now() - 600_000

export const script: Script = {
	area: 'api:account',
	setup: [
		`INSERT INTO api_tokens (id, userId, hash, scopes, label, createdAt, lastUsedAt, expiresAt, revokedAt) VALUES ('${API_TOKEN_ID}', '${DANA.id}', '${new CryptoHasher('sha256').update(API_TOKEN).digest('hex')}', '[":*"]', 'Contract', ${TOKEN_AT}, ${TOKEN_AT}, NULL, NULL)`,
		...reuseSetup,
	],
	steps: [
		...instance,
		...registration,
		...oddRegistration,
		...signIns,
		...refresh,
		...reuse,
		...sessions,
		...passwordChange,
		...tokens,
		...profile,
		...oddProfile,
		...preferences,
		...oddPreferences,
		...avatar,
		...deletion,
		...oddSignIns,
		...instance,
	],
	normalise,
}
