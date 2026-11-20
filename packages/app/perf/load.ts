import { invariant } from '@crutchcrew/invariant'
import autocannon from 'autocannon'

import budgets from './budgets.json'
import { seededVideoId } from './seed'
import { withPerfServer } from './server'

const routes = {
	home: '/',
	latest: '/feed/subscriptions?tab=latest',
	watch: `/watch?v=${seededVideoId}`,
	history: '/feed/history',
	'auth/feed': '/api/v1/auth/feed',
} as const

await withPerfServer(async (baseURL, cookie) => {
	let failed = false
	// One connection: the budgets are per-render latency. With more, a single-threaded server mostly
	// measures queueing (10 connections turned a 24 ms home render into a 456 ms p95).
	invariant.log('Load: 1 connection, 15 seconds per route; p95 budget allows a 20% warning margin')
	invariant.warn(
		'Watch still calls getChannelInfo (YouTube), warms PO tokens and requests Return YouTube Dislike, even with fresh seeded video details.',
	)

	for (const [name, path] of Object.entries(routes)) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		const route = name as keyof typeof routes

		// oxlint-disable-next-line eslint/no-await-in-loop
		const response = await fetch(new URL(path, baseURL), {
			headers: { cookie },
			redirect: 'manual',
			signal: AbortSignal.timeout(60_000),
		})

		// oxlint-disable-next-line eslint/no-await-in-loop
		const html = await response.text()

		if (!response.ok) {
			throw new Error(`Warm-up ${path}: HTTP ${response.status}`)
		}

		if (route === 'watch' && !html.includes('<article')) {
			invariant.warn(
				'Watch rendered the unavailable fallback: synthetic channel metadata cannot be fetched from YouTube. Measuring this response anyway.',
			)
		}

		const latencies: number[] = []

		// oxlint-disable-next-line eslint/no-await-in-loop
		const result = await new Promise<autocannon.Result>((resolve, reject) => {
			const instance = autocannon(
				{ url: new URL(path, baseURL).href, connections: 1, duration: 15, headers: { cookie } },
				// oxlint-disable-next-line eslint/no-shadow
				(error, result) => {
					// oxlint-disable-next-line typescript/strict-boolean-expressions
					if (error) {
						reject(error instanceof Error ? error : new Error(String(error)))
					} else {
						resolve(result)
					}
				},
			)

			// Autocannon's summary omits p95. Use its completed-response timings, not p97.5.
			// oxlint-disable-next-line eslint/max-params, typescript/strict-void-return
			instance.on('response', (_client, _status, _bytes, elapsed) => latencies.push(elapsed))
		})

		latencies.sort((a, b) => a - b)
		const p95 = latencies[Math.ceil(latencies.length * 0.95) - 1] ?? Infinity
		const budget = budgets[route]
		const unhealthy = result.errors > 0 || result.non2xx > 0 || latencies.length === 0
		// oxlint-disable-next-line eslint/no-nested-ternary
		const status = unhealthy || p95 > budget * 1.2 ? 'FAIL' : p95 > budget ? 'WARN' : 'PASS'
		invariant.log(
			`${route}: p95=${p95.toFixed(2)} ms; budget=${budget} ms; ${status}; responses=${latencies.length}, errors=${result.errors}, non2xx=${result.non2xx}`,
		)

		if (status === 'FAIL') {
			failed = true
		}
	}

	if (failed) {
		// oxlint-disable-next-line eslint/no-undef
		process.exitCode = 1
	}
})
