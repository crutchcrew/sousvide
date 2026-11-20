import { env } from 'bun'

import type { APIRoute } from 'astro'

// Register proxy gauges even when no playback request has loaded its route yet.
import '../features/player/server/proxy'
import { config } from '../server/config'
import { constantTimeEqual } from '../server/http'
import { render } from '../server/metrics'

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

// oxlint-disable-next-line eslint/func-style
export const GET: APIRoute = (context) => {
	let allowed: boolean

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (config.metricsToken) {
		allowed = constantTimeEqual(
			`Bearer ${config.metricsToken}`,
			context.request.headers.get('Authorization') ?? '',
		)
	} else if (env.NODE_ENV === 'production') {
		// Production never trusts the connection's address: SOUSVIDE_METRICS_TOKEN is required.
		allowed = false
	} else {
		// A reverse proxy on the same host also connects from loopback; requests it forwards carry
		// forwarding headers, so only direct local scrapes get in without a token.
		const forwarded = ['forwarded', 'x-forwarded-for', 'x-real-ip'].some((name) =>
			context.request.headers.has(name),
		)

		allowed = !forwarded && loopback.has(context.clientAddress)
	}

	if (!allowed) {
		return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
	}

	return new Response(render(), {
		headers: {
			'Content-Type': 'text/plain; version=0.0.4',
			'Cache-Control': 'no-store',
		},
	})
}
