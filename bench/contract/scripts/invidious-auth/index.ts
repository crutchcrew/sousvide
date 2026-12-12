/*
 * `api:invidious-auth`: the Invidious API's signed-in routes, `/api/v1/auth/*` (the stacks run with
 * `SOUSVIDE_ENABLE_INVIDIOUS_API=on`). Every JSON answer is checked against the app's arktype
 * contract for it (`server/invidious/contracts/`), errors against upstream's `{ error }`.
 *
 * Covered: the feed (paging, the 30-day window, hidden videos and channels, members-only,
 * unavailable, upcoming and other types), History (paging, watches, the `progress` limit, watch
 * history off), playlists (list, pages, aliases, someone else's, every write and its validation in
 * the order the TS checks it), entries by `indexId`, Liked (the recommendation pool reset),
 * subscriptions, notifications, a token's scopes (and a scope that makes the TS throw), the
 * credentials (API token by header and `SID` cookie, the session cookie, Basic, revoked and
 * malformed ones), CSRF, and what the engine hands to Bun: subscribing, a video the database
 * doesn't have or has as a stub, Basic credentials, `OPTIONS` and `HEAD`. Bun-served reads
 * (`GET /api/v1/playlists/<plid>`, `GET /api/watch/<id>`) check what the engine wrote.
 */
import type { Script } from '../../lib/script'
import { bodies } from './bodies'
import { credentials } from './credentials'
import { edits } from './edits'
import { history, subscriptions } from './history'
import { oddJson } from './odd-json'
import { feed, reads } from './reads'
import { normalise, setup } from './setup'
import { videos } from './videos'

export const script: Script = {
	area: 'api:invidious-auth',
	setup,
	// The ids `POST /api/v1/auth/playlists` makes up: 16 of `[a-z0-9]`, never a seeded user's
	volatile: [/(?<![\w-])(?!perf\d{12}(?![\w-]))[a-z0-9]{16}(?![\w-])/gu],
	normalise,
	steps: [
		...credentials,
		...feed,
		...reads,
		...edits,
		...bodies,
		...oddJson,
		...videos,
		...history,
		...subscriptions,
	],
}
