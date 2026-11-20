import type { APIRoute } from 'astro'

import { version } from '../../package.json'
import { dbHealthy } from '../server/db'

/**
 * `GET /healthz`: liveness check used by the container HEALTHCHECK.
 * Returns `ok v${version}` (200) when the DB is reachable, `error v${version}` (503) otherwise.
 */
// oxlint-disable-next-line eslint/func-style
export const GET: APIRoute = () => {
	const status = dbHealthy() ? 200 : 503
	const body = status === 200 ? `ok v${version}\n` : `error v${version}\n`

	return new Response(body, {
		status,
		headers: { 'content-type': 'text/plain; charset=utf-8' },
	})
}
