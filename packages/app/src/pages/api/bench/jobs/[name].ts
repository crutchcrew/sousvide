import type { APIRoute } from 'astro'

import { benchMode } from '#/server/bench-mode'
import { HttpError, route } from '#/server/http'
import { runJobNow } from '#/server/jobs/runner'

/**
 * `POST /api/bench/jobs/<name>`: runs a background job now and answers with its stats once it
 * finishes, so `bench/` can measure requests while `cache-prune` or `db-maintenance` runs. A 404
 * unless the process runs with `SOUSVIDE_BENCH=1`.
 */
export const POST: APIRoute = route.authorized(
	'user',
	async ({ params }) => {
		const stats = benchMode ? await runJobNow(params.name ?? '') : null

		if (stats === null) {
			throw new HttpError(404, 'NOT_FOUND', 'No such job')
		}

		return Response.json(stats)
	},
	{ noStore: true },
)
