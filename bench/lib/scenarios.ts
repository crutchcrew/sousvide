/*
 * The scenarios and their cases. A case is one load shape against one route family; the runner
 * warms it up, then measures it `--runs` times back to back. bench/README.md says what each one
 * measures and why it uses the concurrency it does.
 */
import { apiAreas } from './api-areas'
import { type Case, type CaseLoad, MEDIA_BYTES, MIB } from './case'
import { MEDIA_HOST, mediaQuery, PERF_USER, SEEDED_VIDEO_ID } from './env'
import type { LoadRequest } from './load'
import { maintenance } from './maintenance'
import type { Minted } from './mint'

const RANGE_BYTES = 8 * MIB

function page(name: string, path: string): Case {
	return {
		name: `pages/${name}`,
		description: `GET ${path} as the signed-in seeded user, one request at a time (render latency)`,
		connections: 1,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => ({
			requests: [{ path, headers: { cookie: await ctx.cookie(), accept: 'text/html' } }],
		}),
	}
}

function api(name: string, path: string): Case {
	return {
		name: `api-json/${name}`,
		description: `GET ${path} as the signed-in seeded user, 8 connections`,
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 6000,
		setup: async (ctx) => ({
			requests: [{ path, headers: { cookie: await ctx.cookie(), accept: 'application/json' } }],
		}),
	}
}

/** Media requests rotate across many users: the per-user proxy limits must not be what is measured. */
function mediaRequests(
	minted: Minted,
	path: (index: number) => string,
	rangeBytes: number,
): LoadRequest[] {
	const slots = Math.floor((MEDIA_BYTES - rangeBytes) / rangeBytes) + 1

	return minted.cookies.map((cookie, index) => {
		const start = (index % slots) * rangeBytes

		return {
			path: path(index),
			headers: { cookie, range: `bytes=${start}-${start + rangeBytes - 1}` },
		}
	})
}

const proxyQuery = new URLSearchParams({ __host: MEDIA_HOST })

for (const [key, value] of mediaQuery(MEDIA_BYTES)) {
	proxyQuery.append(key, value)
}

const proxyPath = `/player/proxy/videoplayback?${proxyQuery.toString()}`

const thumbnailIds = Array.from(
	{ length: 32 },
	(_, index) => `bench${String(index).padStart(6, '0')}`,
)

function imageTransform(id: string): string {
	const href = encodeURIComponent(`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`)

	// Built by hand so a `{n}` id stays a placeholder rather than being encoded.
	return `/_image?href=${href.replace('%7Bn%7D', '{n}')}&w=480&h=270&f=webp`
}

/** The harness's own ceiling: the media ranges straight from the mock. */
function ceilingLoad(): CaseLoad {
	return {
		stream: true,
		requests: Array.from({ length: 8 }, (_, index) => ({
			path: `/googlevideo/videoplayback?${mediaQuery(MEDIA_BYTES).toString()}`,
			headers: { range: `bytes=${index * RANGE_BYTES}-${(index + 1) * RANGE_BYTES - 1}` },
		})),
	}
}

const media: Case[] = [
	{
		name: 'media/ceiling-8mib',
		description:
			'The 8 MiB ranges straight from the mock, no server: what the client and mock can do (stack-independent)',
		target: 'mock',
		connections: 8,
		clientProcesses: 4,
		warmupMs: 1000,
		durationMs: 4000,
		setup: async () => {
			const load = await Promise.resolve(ceilingLoad())

			return load
		},
	},
	{
		name: 'media/proxy-8mib',
		description:
			'GET /player/proxy/videoplayback, 8 MiB ranges, 8 concurrent streams, 100 signed-in users',
		connections: 8,
		clientProcesses: 4,
		warmupMs: 2000,
		durationMs: 8000,
		setup: async (ctx) => {
			const minted = await ctx.mint(1, 100)

			return { stream: true, requests: mediaRequests(minted, () => proxyPath, RANGE_BYTES) }
		},
	},
	{
		name: 'media/videoplayback-8mib',
		description:
			'GET signed Invidious /videoplayback, 8 MiB ranges, 8 concurrent streams, 100 users',
		connections: 8,
		clientProcesses: 4,
		warmupMs: 2000,
		durationMs: 8000,
		setup: async (ctx) => {
			const minted = await ctx.mint(101, 100)

			function signedPath(index: number): string {
				return minted.videoplayback[index] ?? ''
			}

			return { stream: true, requests: mediaRequests(minted, signedPath, RANGE_BYTES) }
		},
	},
	{
		name: 'media/proxy-ttfb',
		description:
			'GET /player/proxy/videoplayback, 64 KiB ranges, one at a time: per-request overhead and time to first byte',
		connections: 1,
		warmupMs: 2000,
		durationMs: 5000,
		setup: async (ctx) => {
			// Each user's `proxy` bucket holds 120 requests and refills 4/s, and the stack keeps it across
			// runs: 300 users capped a server faster than ~3000 req/s with 429s. The seed has users 0–999.
			const minted = await ctx.mint(201, 799)

			return { stream: true, requests: mediaRequests(minted, () => proxyPath, 64 * 1024) }
		},
	},
]

const COLD_IDS = 10_000_000_000

const images: Case[] = [
	{
		name: 'images/vi',
		description:
			'GET /vi/<id>/<file>, 32 videos × 4 sizes, 8 connections (a pass-through: no cache)',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 5000,
		setup: async (ctx) => {
			const cookie = await ctx.cookie()
			const files = ['mqdefault.jpg', 'hqdefault.jpg', 'sddefault.jpg', 'maxresdefault.jpg']

			return {
				requests: thumbnailIds.flatMap((id) =>
					files.map((name) => ({ path: `/vi/${id}/${name}`, headers: { cookie } })),
				),
			}
		},
	},
	{
		name: 'images/transform-cold',
		description:
			'GET /_image (maxresdefault → 480×270 WebP), a new source every request: fetch + sharp + cache write, 4 connections',
		connections: 4,
		warmupMs: 2000,
		durationMs: 5000,
		setup: async (ctx) => ({
			requests: [{ path: imageTransform('{n}'), headers: { cookie: await ctx.cookie() } }],
			// 11 digits make a valid video id. The warm-up takes the start of the range.
			counterStart: COLD_IDS,
		}),
		run: (_ctx, run) => ({ counterStart: COLD_IDS + (run + 1) * 1_000_000 }),
	},
	{
		name: 'images/transform-warm',
		description: 'GET /_image for 32 transforms already in the disk cache, 8 connections',
		connections: 8,
		clientProcesses: 2,
		warmupMs: 2000,
		durationMs: 5000,
		setup: async (ctx) => {
			const cookie = await ctx.cookie()

			return {
				requests: thumbnailIds.map((id) => ({ path: imageTransform(id), headers: { cookie } })),
			}
		},
	},
]

export const SCENARIOS = {
	pages: [
		page('home', '/'),
		page('watch', `/watch?v=${SEEDED_VIDEO_ID}`),
		page('history', '/feed/history'),
		page('latest', '/feed/subscriptions?tab=latest'),
	],
	'api-json': [
		api('playlists', '/api/playlists'),
		api('history', `/api/playlists/HL${PERF_USER.id}`),
		api('subscriptions', '/api/subscriptions'),
		api('auth-feed', '/api/v1/auth/feed'),
		api('feed', '/api/feed'),
	],
	'api-areas': apiAreas,
	media,
	images,
	maintenance: [maintenance],
} as const satisfies Readonly<Record<string, readonly Case[]>>

export type ScenarioName = keyof typeof SCENARIOS

export function isScenarioName(name: string): name is ScenarioName {
	return Object.hasOwn(SCENARIOS, name)
}

/** `--quick`: the same cases with short windows, to check the harness, not to measure. */
export function quickCase(entry: Case): Case {
	return {
		...entry,
		warmupMs: 500,
		durationMs: entry.name.startsWith('maintenance/') ? 8000 : 1500,
	}
}
