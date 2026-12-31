/*
 * Serves the page and six synthetic HLS streams on one origin, so nothing leaves the machine:
 * `live` (a sliding window without an end tag), `held` (the same once a spec lets it through),
 * `cue` (the same during an ad, which YouTube marks with a date range over the live edge), `ladder`
 * (the same in several qualities, with slow playlists), `recorded` (the same segments with an end
 * tag) and `broken` (its playlists fail).
 * Every segment is the Shaka smoke test's fixture, 1.92 s of a test pattern and a tone, moved to its
 * place on the timeline. `recorded` has both tracks in one MPEG-TS segment; the live ones have them
 * apart, as YouTube's live streams do: MPEG-TS video, and bare AAC audio that is named like MPEG-TS.
 */
import { build, env, file, fileURLToPath, serve, sleep, Transpiler } from 'bun'
import { readFileSync } from 'node:fs'

import { compile, compileModule } from 'svelte/compiler'

import { audioAt, SEGMENT_SECS, segmentAt, videoAt } from './segments'

const RECORDED_SEGMENTS = 20

/** The live window, about a minute. */
const WINDOW_SEGMENTS = 30

const typescript = new Transpiler({ loader: 'ts' })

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
				builder.onLoad({ filter: /\.svelte\.[jt]s$/u }, ({ path }) => ({
					contents: compileModule(typescript.transformSync(readFileSync(path, 'utf8')), {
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

const VARIANT =
	'#EXT-X-STREAM-INF:BANDWIDTH=200000,CODECS="avc1.4d400c,mp4a.40.2",RESOLUTION=160x90,FRAME-RATE=12.5'

/**
 * The sizes the `ladder` stream says it has, each with another H.264 profile, as YouTube's live
 * ladder mixes them. All carry the same picture: only the switching matters.
 */
const LADDER = [
	[640, 360, 'avc1.42c00c'],
	[854, 480, 'avc1.4d400c'],
	[1280, 720, 'avc1.64000c'],
] as const

/** How long a `ladder` playlist takes, so that a second pick lands while the first is loading. */
const LADDER_PLAYLIST_DELAY_MS = 150

const RECORDED_MASTER = ['#EXTM3U', VARIANT, 'media.m3u8', ''].join('\n')

const LIVE_MASTER = [
	'#EXTM3U',
	'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",NAME="Default",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"',
	`${VARIANT},AUDIO="234"`,
	'video.m3u8',
	'',
].join('\n')

const LADDER_MASTER = [
	'#EXTM3U',
	'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",NAME="Default",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"',
	...LADDER.flatMap(([width, height, codec]) => [
		`#EXT-X-STREAM-INF:BANDWIDTH=${height * 1000},CODECS="${codec},mp4a.40.2",RESOLUTION=${width}x${height},FRAME-RATE=12.5,AUDIO="234"`,
		`video.m3u8?height=${height}`,
	]),
	'',
].join('\n')

/** A playlist of segments named `<track>-<position>.ts`. */
function playlist(
	track: string,
	{
		first,
		count,
		ended,
		tags = [],
	}: { first: number; count: number; ended: boolean; tags?: string[] },
): string {
	const segments = Array.from({ length: count }, (_, index) => [
		`#EXTINF:${SEGMENT_SECS},`,
		`${track}-${first + index}.ts`,
	])

	return [
		'#EXTM3U',
		'#EXT-X-VERSION:3',
		'#EXT-X-TARGETDURATION:2',
		`#EXT-X-MEDIA-SEQUENCE:${first}`,
		...tags,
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

function livePlaylist(track: string, tags: string[] = []): Response {
	return new Response(
		playlist(track, { first: published(), count: WINDOW_SEGMENTS, ended: false, tags }),
		{ headers: PLAYLIST_HEADERS },
	)
}

/** A live playlist during an ad that started before its window and outlasts the test. */
function cuePlaylist(track: string): Response {
	const windowStart = started + published() * SEGMENT_SECS * 1000

	return livePlaylist(track, [
		`#EXT-X-PROGRAM-DATE-TIME:${new Date(windowStart).toISOString()}`,
		`#EXT-X-DATERANGE:ID="ad",CLASS="ad",START-DATE="${new Date(started - 10_000).toISOString()}",DURATION=3600,X-AD="1"`,
	])
}

async function ladderPlaylist(track: string): Promise<Response> {
	await sleep(LADDER_PLAYLIST_DELAY_MS)

	return livePlaylist(track)
}

/** Settles once a spec posts to `/held/release`; every page starts it over. */
let held = Promise.withResolvers<undefined>()

const TRACKS = new Map([
	['media', segmentAt],
	['video', videoAt],
	['audio', audioAt],
])

export const server = serve({
	hostname: '127.0.0.1',
	port: Number(env.E2E_HLS_PORT ?? 4403),
	routes: {
		'/': () => {
			held = Promise.withResolvers<undefined>()

			return new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } })
		},
		'/page.js': () => new Response(script),
		'/transmuxer-worker.js': new Response(file(workerPath)),
		'/broken/*': new Response(null, { status: 502 }),
		'/live/master.m3u8': () => new Response(LIVE_MASTER, { headers: PLAYLIST_HEADERS }),
		'/live/video.m3u8': () => livePlaylist('video'),
		'/live/audio.m3u8': () => livePlaylist('audio'),
		'/held/master.m3u8': async () => {
			await held.promise

			return new Response(LIVE_MASTER, { headers: PLAYLIST_HEADERS })
		},
		'/held/release': () => {
			held.resolve()

			return new Response()
		},
		'/held/video.m3u8': () => livePlaylist('video'),
		'/held/audio.m3u8': () => livePlaylist('audio'),
		'/cue/master.m3u8': () => new Response(LIVE_MASTER, { headers: PLAYLIST_HEADERS }),
		'/cue/video.m3u8': () => cuePlaylist('video'),
		'/cue/audio.m3u8': () => cuePlaylist('audio'),
		'/ladder/master.m3u8': () => new Response(LADDER_MASTER, { headers: PLAYLIST_HEADERS }),
		'/ladder/video.m3u8': async () => ladderPlaylist('video'),
		'/ladder/audio.m3u8': async () => ladderPlaylist('audio'),
		'/recorded/master.m3u8': () => new Response(RECORDED_MASTER, { headers: PLAYLIST_HEADERS }),
		'/recorded/media.m3u8': () =>
			new Response(playlist('media', { first: 0, count: RECORDED_SEGMENTS, ended: true }), {
				headers: PLAYLIST_HEADERS,
			}),
		'/:stream/:segment': ({ params }) => {
			const groups = /^(?<track>[a-z]+)-(?<index>\d+)\.ts$/u.exec(params.segment)?.groups
			const bytes = TRACKS.get(groups?.track ?? '')?.(Number(groups?.index))

			// YouTube types its segments as plain bytes, so the player can't tell the audio's format from it.
			return bytes === undefined
				? new Response(null, { status: 404 })
				: new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })
		},
	},
})
