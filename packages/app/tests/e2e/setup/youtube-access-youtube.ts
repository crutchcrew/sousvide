/*
 * Preloaded into the nightly suite's server by youtube-access.spec.ts: no request leaves the machine,
 * and YouTube plays every video (as a live stream, which only needs a manifest), or refuses it.
 * `E2E_YOUTUBE` says how: `blocked` asks for the bot check, `blocked-later` does so once the access
 * and media checks have had their video, and `no-manifest` and `no-segments` refuse that media alone.
 */
import { env, serve } from 'bun'
import { request as httpRequest } from 'node:http'
import type { RequestOptions } from 'node:https'
import { createRequire } from 'node:module'

import { blackManifest, blackMedia } from './black-stream'

// oxlint-disable-next-line playwright/require-hook -- the server loads this file, not Playwright
let streams = 0

/* `blocked-later`: as in a real run, one client meets the bot check all along, and the one that plays does later. */
function refuses(body: string): boolean {
	// Only the client that plays has loaded the player script, which has a timestamp.
	if (body.includes('"signatureTimestamp"')) {
		streams += 1
	}

	return (
		env.E2E_YOUTUBE === 'blocked' ||
		(env.E2E_YOUTUBE === 'blocked-later' &&
			(body.includes('"clientName":"VISIONOS"') || streams > 2))
	)
}

function media(pathname: string): Response {
	const isManifest = pathname.startsWith('/api/manifest/')

	if (env.E2E_YOUTUBE === (isManifest ? 'no-manifest' : 'no-segments')) {
		return new Response('Forbidden', { status: 403 })
	}

	return isManifest
		? new Response(blackManifest('https://offline.googlevideo.com/videoplayback'), {
				headers: { 'content-type': 'application/dash+xml' },
			})
		: new Response(blackMedia(pathname.split('/').at(-1) ?? ''), {
				headers: { 'content-type': 'video/webm' },
			})
}

function player(videoId: string) {
	return {
		playabilityStatus: { status: 'OK' },
		videoDetails: {
			videoId,
			title: 'Offline video',
			author: 'Offline channel',
			channelId: 'UCOfflineYouTubeE2eTest0',
			lengthSeconds: '0',
			viewCount: '1000',
			shortDescription: '',
			allowRatings: true,
			isLive: true,
			isLiveContent: true,
		},
		microformat: {
			playerMicroformatRenderer: {
				externalChannelId: 'UCOfflineYouTubeE2eTest0',
				ownerChannelName: 'Offline channel',
				ownerProfileUrl: 'http://www.youtube.com/@offline',
			},
		},
		streamingData: {
			dashManifestUrl: 'https://manifest.googlevideo.com/api/manifest/dash/offline',
		},
	}
}

function answer({ hostname, pathname }: URL, body: string): Response {
	if (hostname.endsWith('.googlevideo.com')) {
		return media(pathname)
	}

	// The playback client looks up the player script's id, then the script.
	if (pathname === '/iframe_api') {
		return new Response(String.raw`player\/offline0\/`)
	}

	if (pathname.endsWith('/base.js')) {
		return new Response('')
	}

	if (!pathname.startsWith('/youtubei/v1/')) {
		return new Response('Offline', { status: 503 })
	}

	if (!pathname.endsWith('/player')) {
		return Response.json({})
	}

	return Response.json(
		refuses(body)
			? {
					playabilityStatus: {
						status: 'LOGIN_REQUIRED',
						reason: 'Sign in to confirm you’re not a bot',
					},
				}
			: player(/"videoId":"(?<id>[\w-]{11})"/u.exec(body)?.groups?.id ?? ''),
	)
}

async function respond(request: Request): Promise<Response> {
	return answer(new URL(request.url), await request.text())
}

globalThis.fetch = Object.assign(
	async (input: RequestInfo | URL, init?: RequestInit) => respond(new Request(input, init)),
	{ preconnect: fetch.preconnect },
)

/* The app asks for media over `node:https`, past `fetch`. Those requests come here under their own host. */
const mediaServer = serve({
	hostname: '127.0.0.1',
	port: 0,
	async fetch({ url, headers }) {
		const { pathname } = new URL(url)

		return respond(new Request(`https://${headers.get('host')}${pathname}`))
	},
})

function toMediaServer(
	{ host, pathname }: URL,
	{ method, signal }: RequestOptions,
	onResponse: Parameters<typeof httpRequest>[2],
): ReturnType<typeof httpRequest> {
	return httpRequest(
		new URL(pathname, mediaServer.url),
		{ method, signal, headers: { host } },
		onResponse,
	)
}

// An `import` of this module would fix its exports before the app reads them.
// oxlint-disable-next-line typescript/no-unsafe-assignment -- `require` is untyped, and `node:https` has a `request`
const https: { request: typeof toMediaServer } = createRequire(import.meta.url)('node:https')

https.request = toMediaServer
