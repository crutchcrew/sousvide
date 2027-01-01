/*
 * Preloaded into a server: no request leaves the machine, and YouTube has every video asked for.
 * offline-watch.ts sets no `E2E_YOUTUBE` and gets recorded videos, whose stream is the page's to make
 * up. With it, for youtube-access.spec.ts, they are live, as a live stream only needs a manifest, and
 * it says when YouTube asks for the bot check: `blocked` always, `blocked-later` after the first video.
 */
import { env } from 'bun'

// oxlint-disable-next-line playwright/require-hook -- the server loads this file, not Playwright
let hasPlayed = false

const isLive = env.E2E_YOUTUBE !== undefined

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
			lengthSeconds: isLive ? '0' : '600',
			viewCount: '1000',
			shortDescription: '',
			allowRatings: true,
			isLive,
			isLiveContent: isLive,
		},
		microformat: {
			playerMicroformatRenderer: {
				externalChannelId: 'UCOfflineYouTubeE2eTest0',
				ownerChannelName: 'Offline channel',
				ownerProfileUrl: 'http://www.youtube.com/@offline',
			},
		},
		...(isLive && {
			streamingData: {
				dashManifestUrl: 'https://manifest.googlevideo.com/api/manifest/dash/offline',
			},
		}),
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
