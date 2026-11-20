import { Glob } from 'bun'
import path from 'node:path'

import type { APIRoute } from 'astro'

import { minterStatus } from '../features/player/server/po-token'
import { config } from '../server/config'
import { dbHealthy, sqlite } from '../server/db'
import { constantTimeEqual } from '../server/http'
import { circuitStates } from '../server/upstream'

function migrationsApplied(): boolean {
	try {
		const expected = [...new Glob('*/migration.sql').scanSync({ cwd: config.migrationsPath })].map(
			(filename) => path.dirname(filename),
		)

		const applied = new Set(
			sqlite
				.query<{ name: string | null }, []>('SELECT name FROM __drizzle_migrations')
				.all()
				.map((row) => row.name),
		)

		// Pre-v0.1.0 databases retain nine history rows after the squash; Drizzle matches names.
		return expected.length > 0 && expected.every((name) => applied.has(name))
	} catch {
		return false
	}
}

function showDetails(request: Request): boolean {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!config.metricsToken) {
		return false
	}

	return constantTimeEqual(
		`Bearer ${config.metricsToken}`,
		request.headers.get('Authorization') ?? '',
	)
}

// oxlint-disable-next-line eslint/func-style
export const GET: APIRoute = ({ request }) => {
	const circuits = circuitStates()

	const checks = {
		database: dbHealthy(),
		migrations: migrationsApplied(),
		upstreams: circuits['innertube-browse'] !== 'open' && circuits['innertube-player'] !== 'open',
		minter: minterStatus() !== 'failed',
	}

	const healthy = Object.values(checks).every(Boolean)
	const status = healthy ? 'ok' : 'degraded'
	const details = showDetails(request)

	return new Response(details ? JSON.stringify({ status, checks }) : `${status}\n`, {
		status: healthy ? 200 : 503,
		headers: {
			'Content-Type': details ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
			'Cache-Control': 'no-store',
		},
	})
}
