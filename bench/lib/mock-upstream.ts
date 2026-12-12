/*
 * The mock upstream: googlevideo media bytes, ytimg thumbnails and storyboards, ggpht avatars, and a
 * fast 404 for every other host. The app reaches it through SOUSVIDE_UPSTREAM_OVERRIDE (see
 * `upstreamOverride` in ./env.ts), which puts each host family under its own path prefix.
 *
 * Run on its own: `bun bench/lib/mock-upstream.ts [--port 18150] [--media-mib 64]`.
 */
import { argv, serve } from 'bun'
import { stdout } from 'node:process'

import { PORTS } from './env'
import { loadFixtures, type Fixtures } from './fixtures'

const MIB = 1024 * 1024

/** Random, incompressible bytes, so a relay can't win by compressing. */
function mediaPool(bytes: number): Uint8Array {
	const pool = new Uint8Array(bytes)

	// At most 64 KiB per getRandomValues call.
	for (let offset = 0; offset < bytes; offset += 65_536) {
		crypto.getRandomValues(pool.subarray(offset, offset + 65_536))
	}

	return pool
}

interface Span {
	start: number
	end: number
}

/** `bytes=a-b` / `bytes=a-` (header) or `a-b` (googlevideo's `range=` parameter), clamped to `size`. */
function parseSpan(value: string, size: number): Span | null {
	const match = /^(?:bytes=)?(?<start>\d+)-(?<end>\d*)$/u.exec(value.trim())

	if (match?.groups === undefined) {
		return null
	}

	const start = Number(match.groups.start)
	const end = match.groups.end === '' ? size - 1 : Math.min(Number(match.groups.end), size - 1)

	return start <= end ? { start, end } : null
}

const MEDIA_HEADERS = {
	'accept-ranges': 'bytes',
	'cache-control': 'private, max-age=21298',
	'last-modified': 'Tue, 01 Dec 2026 00:00:00 GMT',
	'x-content-type-options': 'nosniff',
	'access-control-allow-origin': 'https://www.youtube.com',
	'timing-allow-origin': 'https://www.youtube.com',
	'alt-svc': 'h3=":443"; ma=2592000',
	server: 'gvs 1.0',
}

function media(request: Request, url: URL, pool: Uint8Array): Response {
	const params = url.searchParams
	const clen = Number(params.get('clen') ?? pool.byteLength)
	const size = Math.min(clen > 0 ? clen : pool.byteLength, pool.byteLength)
	const type = params.get('mime') ?? 'video/mp4'

	if (request.method === 'POST') {
		// A SABR request: answer with a modest UMP-typed body.
		return new Response(pool.subarray(0, 64 * 1024), {
			headers: { ...MEDIA_HEADERS, 'content-type': 'application/vnd.yt-ump' },
		})
	}

	const header = request.headers.get('range')
	const query = params.get('range')
	const requested = header ?? query
	const span = requested === null ? { start: 0, end: size - 1 } : parseSpan(requested, size)

	if (span === null) {
		return new Response(null, {
			status: 416,
			headers: { ...MEDIA_HEADERS, 'content-range': `bytes */${size}` },
		})
	}

	const partial = header !== null

	const headers = new Headers({
		...MEDIA_HEADERS,
		'content-type': type,
		'content-length': String(span.end - span.start + 1),
	})

	if (partial) {
		headers.set('content-range', `bytes ${span.start}-${span.end}/${size}`)
	}

	const body = request.method === 'HEAD' ? null : pool.subarray(span.start, span.end + 1)

	return new Response(body, { status: partial ? 206 : 200, headers })
}

function image(bytes: Uint8Array, type: string, request: Request): Response {
	return new Response(request.method === 'HEAD' ? null : bytes, {
		headers: {
			'content-type': type,
			'content-length': String(bytes.byteLength),
			'cache-control': 'public, max-age=7200',
			'last-modified': 'Tue, 01 Dec 2026 00:00:00 GMT',
			'x-content-type-options': 'nosniff',
			server: 'sffe',
		},
	})
}

function notFound(): Response {
	return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } })
}

function ytimg(rest: string, request: Request, fixtures: Fixtures): Response {
	const thumbnail = /^\/vi(?<webp>_webp)?\/[\w-]{11}\/(?<name>[\w]+)\.(?:jpg|webp)$/u.exec(
		rest,
	)?.groups

	if (thumbnail !== undefined) {
		const set = thumbnail.webp === undefined ? fixtures.jpeg : fixtures.webp
		const bytes = set.get(thumbnail.name ?? '')

		return bytes === undefined
			? notFound()
			: image(bytes, thumbnail.webp === undefined ? 'image/jpeg' : 'image/webp', request)
	}

	if (/^\/sb\/[\w-]{11}\/storyboard3_L\d\/M\d+\.jpg$/u.test(rest)) {
		return image(fixtures.storyboard, 'image/jpeg', request)
	}

	return notFound()
}

export interface MockStats {
	requests: Record<string, number>
	/** Paths the app asked of hosts the mock only answers with 404 (YouTube APIs, RYD, SponsorBlock). */
	other: Record<string, number>
}

export async function startMock(
	port: number,
	mediaBytes: number,
): Promise<ReturnType<typeof serve>> {
	const fixtures = await loadFixtures()
	const pool = mediaPool(mediaBytes)
	const stats: MockStats = { requests: {}, other: {} }

	return serve({
		hostname: '127.0.0.1',
		port,
		idleTimeout: 120,
		fetch(request) {
			const url = new URL(request.url)
			const [, family = '', ...parts] = url.pathname.split('/')
			const rest = `/${parts.join('/')}`

			if (family === '__mock') {
				return Response.json(stats)
			}

			stats.requests[family] = (stats.requests[family] ?? 0) + 1

			switch (family) {
				case 'googlevideo': {
					return rest === '/videoplayback' || rest.startsWith('/videoplayback/')
						? media(request, url, pool)
						: notFound()
				}

				case 'ytimg': {
					return ytimg(rest, request, fixtures)
				}

				case 'ggpht': {
					return image(fixtures.avatar, 'image/jpeg', request)
				}

				default: {
					const key = rest.replaceAll(/\d+/gu, 'N').slice(0, 80)
					stats.other[key] = (stats.other[key] ?? 0) + 1

					return notFound()
				}
			}
		},
	})
}

function option(name: string, fallback: number): number {
	const index = argv.indexOf(name)

	return index === -1 ? fallback : Number(argv[index + 1])
}

if (import.meta.main) {
	const server = await startMock(option('--port', PORTS.mock), option('--media-mib', 64) * MIB)
	stdout.write(`mock upstream listening on ${server.url.href}\n`)
}
