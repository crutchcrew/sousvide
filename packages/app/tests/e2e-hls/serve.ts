/*
 * Serves the page and three synthetic HLS streams on one origin, so nothing leaves the machine:
 * `live` (a sliding window without an end tag), `recorded` (the same segments with one) and `broken`
 * (its playlists fail). Every segment is the Shaka smoke test's fixture, 1.92 s of a test pattern
 * and a tone, moved to its place on the timeline.
 */
import { build, env, file, fileURLToPath, serve } from 'bun'
import { readFileSync } from 'node:fs'

import { compile, compileModule } from 'svelte/compiler'

const SEGMENT_SECS = 1.92

const RECORDED_SEGMENTS = 20

/** The live window, about a minute. */
const WINDOW_SEGMENTS = 30

const PACKET_BYTES = 188

const segment = new Uint8Array(
	await file(new URL('../../../shaka/scripts/fixtures/avc-aac.m2t', import.meta.url)).arrayBuffer(),
)

const bundle = await build({
	entrypoints: [fileURLToPath(new URL('page.ts', import.meta.url))],
	target: 'browser',
	conditions: ['browser'],
	plugins: [
		{
			name: 'svelte',
			setup(builder) {
				builder.onLoad({ filter: /\.svelte$/u }, ({ path }) => ({
					contents: compile(readFileSync(path, 'utf8'), { filename: path, generate: 'client' }).js
						.code,
					loader: 'js',
				}))
				builder.onLoad({ filter: /\.svelte\.js$/u }, ({ path }) => ({
					contents: compileModule(readFileSync(path, 'utf8'), {
						filename: path,
						generate: 'client',
					}).js.code,
					loader: 'js',
				}))
				// Vite's asset URL import of the transmuxer worker.
				builder.onResolve({ filter: /transmuxer-worker\?url$/u }, () => ({
					path: 'worker-url',
					namespace: 'worker-url',
				}))
				builder.onLoad({ filter: /.*/u, namespace: 'worker-url' }, () => ({
					contents: "export default '/transmuxer-worker.js'",
					loader: 'js',
				}))
			},
		},
	],
})

const [script] = bundle.outputs

/** The `width` bits of `value` above its lowest `low`. */
function bits(value: number, low: number, width: number): number {
	return Math.floor(value / 2 ** low) % 2 ** width
}

/** Adds `ticks` to the 33-bit timestamp that starts at `offset`, keeping its prefix and marker bits. */
function shift(bytes: Uint8Array, offset: number, ticks: number): void {
	const [a = 0, b = 0, c = 0, d = 0, e = 0] = bytes.subarray(offset, offset + 5)

	const value =
		bits(a, 1, 3) * 2 ** 30 +
		b * 2 ** 22 +
		bits(c, 1, 7) * 2 ** 15 +
		d * 2 ** 7 +
		bits(e, 1, 7) +
		ticks

	bytes.set(
		[
			bits(a, 4, 4) * 16 + bits(value, 30, 3) * 2 + 1,
			bits(value, 22, 8),
			bits(value, 15, 7) * 2 + 1,
			bits(value, 7, 8),
			bits(value, 0, 7) * 2 + 1,
		],
		offset,
	)
}

/** The segment with its PES timestamps moved to position `index`. */
function segmentAt(index: number): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(segment)
	const ticks = Math.round(index * SEGMENT_SECS * 90_000)

	for (let start = 0; start < bytes.length; start += PACKET_BYTES) {
		const adaptation = bits(bytes[start + 3] ?? 0, 5, 1) * (1 + (bytes[start + 4] ?? 0))
		const payload = start + 4 + adaptation
		const pes = bytes[payload] === 0 && bytes[payload + 1] === 0 && bytes[payload + 2] === 1

		if (bits(bytes[start + 1] ?? 0, 6, 1) === 0 || !pes) {
			continue
		}

		const flags = bits(bytes[payload + 7] ?? 0, 6, 2)

		if (flags >= 2) {
			shift(bytes, payload + 9, ticks)
		}

		if (flags === 3) {
			shift(bytes, payload + 14, ticks)
		}
	}

	return bytes
}

const MASTER = [
	'#EXTM3U',
	'#EXT-X-STREAM-INF:BANDWIDTH=200000,CODECS="avc1.4d400a,mp4a.40.2",RESOLUTION=160x90,FRAME-RATE=12.5',
	'media.m3u8',
	'',
].join('\n')

function playlist(first: number, count: number, ended: boolean): string {
	const segments = Array.from({ length: count }, (_, index) => [
		`#EXTINF:${SEGMENT_SECS},`,
		`${first + index}.ts`,
	])

	return [
		'#EXTM3U',
		'#EXT-X-VERSION:3',
		'#EXT-X-TARGETDURATION:2',
		`#EXT-X-MEDIA-SEQUENCE:${first}`,
		...segments.flat(),
		...(ended ? ['#EXT-X-ENDLIST'] : []),
		'',
	].join('\n')
}

const PLAYLIST_HEADERS = {
	'content-type': 'application/vnd.apple.mpegurl',
	'cache-control': 'no-store',
}

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>HLS</title>
<meta name="viewport" content="width=device-width">
<style>video { width: 320px; height: 180px }</style>
<body><script type="module" src="/page.js"></script></body></html>`

const workerPath = fileURLToPath(import.meta.resolve('@crutchcrew/shaka/transmuxer-worker'))

const started = Date.now()

/** How many segments the live stream has published since the server started. */
function published(): number {
	return Math.floor((Date.now() - started) / 1000 / SEGMENT_SECS)
}

let lookups = 0

export const server = serve({
	hostname: '127.0.0.1',
	port: Number(env.E2E_HLS_PORT ?? 4403),
	routes: {
		'/': () => new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
		'/page.js': () => new Response(script),
		'/transmuxer-worker.js': new Response(file(workerPath)),
		'/lookup': {
			GET: () => Response.json(lookups),
			POST: () => {
				lookups += 1

				return new Response(null, { status: 204 })
			},
			DELETE: () => {
				lookups = 0

				return new Response(null, { status: 204 })
			},
		},
		'/broken/*': new Response(null, { status: 502 }),
		'/:stream/master.m3u8': () => new Response(MASTER, { headers: PLAYLIST_HEADERS }),
		'/live/media.m3u8': () =>
			new Response(playlist(published(), WINDOW_SEGMENTS, false), { headers: PLAYLIST_HEADERS }),
		'/recorded/media.m3u8': () =>
			new Response(playlist(0, RECORDED_SEGMENTS, true), { headers: PLAYLIST_HEADERS }),
		'/:stream/:segment': ({ params }) => {
			const index = /^(?<index>\d+)\.ts$/u.exec(params.segment)?.groups?.index

			return index === undefined
				? new Response(null, { status: 404 })
				: new Response(segmentAt(Number(index)), { headers: { 'content-type': 'video/mp2t' } })
		},
	},
})
