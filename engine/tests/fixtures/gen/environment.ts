/*
 * The environment the app's config reads, set before any app module loads: `generate.ts` imports
 * this first, so the generators' static imports of the app see it.
 */
import { env } from 'bun'

import { installClock, SECRETS } from './common'

Object.assign(env, {
	SOUSVIDE_AUTH_SECRETS: SECRETS.primary,
	SOUSVIDE_ACCESS: 'public',
	SOUSVIDE_TRUST_PROXY: '10.0.0.0/8',
	SOUSVIDE_PROXY_DAILY_BYTES: '1000',
	SOUSVIDE_DATABASE_PATH: ':memory:',
	SOUSVIDE_MIGRATIONS_PATH: new URL('../../../../packages/app/src/db/migrations', import.meta.url)
		.pathname,
	SOUSVIDE_ENABLE_INVIDIOUS_API: 'on',
})

installClock()
