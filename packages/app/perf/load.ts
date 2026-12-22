import { invariant } from '@crutchcrew/invariant'
import autocannon from 'autocannon'

import budgets from './budgets.json'
import { seededVideoId } from './seed'
import { withPerfServer } from './server'

interface Route {
	path: string
	/** Why the warm-up response isn't the page the budget is for; null when it is. */
	unready?: (body: string) => string | null
}

/* Half a page: a feed this short is a broken seed or feed, not the grid the budget is for. */
const minimumFeedVideos = 30

/* One route per budget: `satisfies` names a key that is missing or extra on either side. */
const routes = {
	home: { path: '/' },
	'home-feed': {
		// The home page is a shell; the browser fetches the grid from here.
		path: '/partials/home-feed',
		unready(html) {
			const videos = new Set(html.match(/href="\/watch\?v=[\w-]+/gu)).size

			return videos >= minimumFeedVideos
				? null
				: `the feed links ${videos} videos; at least ${minimumFeedVideos} expected`
		},
	},
	latest: { path: '/feed/subscriptions?tab=latest' },
	watch: {
		path: `/watch?v=${seededVideoId}`,
		// Only a video that loaded and plays gets the player; every error state renders without it.
		unready: (html) =>
			html.includes('data-watch-player')
				? null
				: 'Watch rendered an error state instead of the seeded video',
	},
	history: { path: '/feed/history' },
	'videos/:id': {
		path: `/api/v1/videos/${seededVideoId}`,
		unready(json) {
			// SAFETY: videoId is only compared with the seeded id; any other shape reports the route unready.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON.parse returns any.
			const { videoId } = JSON.parse(json) as { videoId?: unknown }

			return videoId === seededVideoId ? null : "the response is not the seeded video's"
		},
	},
	'auth/feed': { path: '/api/v1/auth/feed' },
} satisfies Record<keyof typeof budgets, Route>

/* The JSON can change without a type check (the nightly run doesn't run one): check it here too. */
const unbudgeted = Object.keys(routes).filter((name) => !Object.hasOwn(budgets, name))

const unmeasured = Object.keys(budgets).filter((name) => !Object.hasOwn(routes, name))

if (unbudgeted.length > 0 || unmeasured.length > 0) {
	throw new Error(
		`perf/load.ts routes and perf/budgets.json keys must match. No budget: ${unbudgeted.join(', ') || 'none'}. Not measured: ${unmeasured.join(', ') || 'none'}.`,
	)
}

await withPerfServer(
	async (baseURL, cookie) => {
		let failed = false
		// One connection: the budgets are per-render latency. With more, a single-threaded server mostly
		// measures queueing (10 connections turned a 24 ms home render into a 456 ms p95).
		invariant.log(
			'Load: 1 connection, 15 seconds per route; p95 budget allows a 20% warning margin',
		)
		invariant.log(
			'YouTube is offline: the seeded video answers from fixtures; the channel page, PO tokens and dislikes fail fast.',
		)

		for (const [name, route] of Object.entries(routes)) {
			// SAFETY: Object.entries(routes) yields only the keys of routes, which match the budgets.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.entries widens keys to string.
			const budget = budgets[name as keyof typeof routes]
			const { path } = route

			// oxlint-disable-next-line eslint/no-await-in-loop
			const response = await fetch(new URL(path, baseURL), {
				headers: { cookie },
				redirect: 'manual',
				signal: AbortSignal.timeout(60_000),
			})

			// oxlint-disable-next-line eslint/no-await-in-loop
			const body = await response.text()

			if (!response.ok) {
				throw new Error(`Warm-up ${path}: HTTP ${response.status}`)
			}

			const unready = 'unready' in route ? route.unready(body) : null

			// Timing a fallback or an empty page would pass a budget the real page never met.
			if (unready !== null) {
				invariant.error(`${name}: INCOMPLETE; budget=${budget} ms; not measured: ${unready}`)
				failed = true
				continue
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
							reject(error instanceof Error ? error : new Error(`${error}`))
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
			const unhealthy = result.errors > 0 || result.non2xx > 0 || latencies.length === 0
			// oxlint-disable-next-line eslint/no-nested-ternary
			const status = unhealthy || p95 > budget * 1.2 ? 'FAIL' : p95 > budget ? 'WARN' : 'PASS'
			invariant.log(
				`${name}: p95=${p95.toFixed(2)} ms; budget=${budget} ms; ${status}; responses=${latencies.length}, errors=${result.errors}, non2xx=${result.non2xx}`,
			)

			if (status === 'FAIL') {
				failed = true
			}
		}

		if (failed) {
			// oxlint-disable-next-line eslint/no-undef
			process.exitCode = 1
		}
	},
	{ preload: ['./perf/youtube.ts'] },
)
