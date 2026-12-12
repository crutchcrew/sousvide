/*
 * Generates the parity fixtures the engine's Rust tests load: every expected value comes from the
 * app's own modules, so the Rust ports are checked against the TypeScript they replace. Run it from
 * the repository root after changing either side:
 *
 *   bun engine/tests/fixtures/generate.ts
 *
 * It sets the environment the app's config reads before anything from the app loads, and fixes
 * `Date.now()` and the one random session id, so every run writes the same files. It then formats
 * them the way the repository's check expects. `tsconfig.json` here maps the app's dependencies,
 * because the engine has none of its own.
 */
import './gen/environment'
import { spawnSync } from 'bun'
import { join } from 'node:path'

import { accessFixtures } from './gen/access'
import { clientAddressFixtures } from './gen/client-address'
import { identityFixtures } from './gen/identity'
import { limitFixtures } from './gen/limits'
import { secretFixtures } from './gen/secrets'
import { sessionSweepFixtures } from './gen/session-sweep'
import { signedUrlFixtures } from './gen/signed-urls'
import { ticketFixtures } from './gen/tickets'

// The limits run first: their sequence starts from the process-wide limiter's empty state.
const generators = [
	limitFixtures,
	accessFixtures,
	secretFixtures,
	ticketFixtures,
	signedUrlFixtures,
	clientAddressFixtures,
	identityFixtures,
	sessionSweepFixtures,
]

for (const generateFixture of generators) {
	// oxlint-disable-next-line eslint/no-await-in-loop -- the generators share one clock, so they run in order
	await generateFixture()
}

// The fixtures are committed, so they take the repository's formatting.
const formatted = spawnSync(['bun', '--bun', 'vp', 'fmt', import.meta.dir], {
	cwd: join(import.meta.dir, '../../..'),
	stdout: 'inherit',
	stderr: 'inherit',
})

if (!formatted.success) {
	throw new Error('Formatting the fixtures failed')
}
