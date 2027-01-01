/*
 * Preloaded into the nightly suite's server by youtube-access.spec.ts: no request leaves the machine,
 * and YouTube plays every video (as a live stream, which only needs a manifest), or asks for the bot
 * check. `E2E_YOUTUBE` says when: `blocked` always, `blocked-later` after the first video.
 */
import { env } from 'bun'

// oxlint-disable-next-line playwright/require-hook -- the server loads this file, not Playwright
let hasPlayed = false

function refuses(body: string): boolean {
	// The server asks as this client only once it has a live stream to play.
	hasPlayed ||= env.E2E_YOUTUBE === 'blocked-later' && body.includes('"clientName":"iOS"')

	return env.E2E_YOUTUBE === 'blocked' || hasPlayed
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

function answer({ pathname }: URL, body: string): Response {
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

globalThis.fetch = Object.assign(
	async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)

		return answer(new URL(request.url), await request.text())
	},
	{ preconnect: fetch.preconnect },
)
