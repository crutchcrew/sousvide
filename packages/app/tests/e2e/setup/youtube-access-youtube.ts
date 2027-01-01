/*
 * Preloaded into a server: no request leaves the machine, and YouTube has every video asked for.
 * offline-watch.ts sets no `E2E_YOUTUBE` and gets recorded videos, whose stream is the page's to make
 * up. With it, for youtube-access.spec.ts, they are live, as a live stream only needs a manifest, and
 * it says when YouTube asks for the bot check: `blocked` always, `blocked-later` after the first video.
 * DeArrow is the stand-in the run started, on this machine.
 */
import { env } from 'bun'

import courseLockups from '#tests/fixtures/youtube-course-lockups.json'

import { captionTracks, timedtext } from './offline-captions'

// oxlint-disable-next-line playwright/require-hook -- the server loads this file, not Playwright
let hasPlayed = false

const { lockupViewModel } = courseLockups.courseVideo

/** The one video YouTube relates to every other. The recorded one's id isn't an id the watch page opens. */
const related = { ...lockupViewModel, contentId: 'offlineNxtA' }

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
			title:
				videoId === related.contentId
					? related.metadata.lockupMetadataViewModel.title.content
					: 'Offline video',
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
		captions: { playerCaptionsTracklistRenderer: { captionTracks: captionTracks(videoId) } },
		...(isLive && {
			streamingData: {
				dashManifestUrl: 'https://manifest.googlevideo.com/api/manifest/dash/offline',
			},
		}),
	}
}

function answer(url: URL, body: string): Response {
	const { pathname } = url

	// The playback client looks up the player script's id, then the script.
	if (pathname === '/iframe_api') {
		return new Response(String.raw`player\/offline0\/`)
	}

	if (pathname.endsWith('/base.js')) {
		return new Response('')
	}

	if (pathname === '/api/timedtext') {
		return timedtext(url)
	}

	if (!pathname.startsWith('/youtubei/v1/')) {
		return new Response('Offline', { status: 503 })
	}

	if (pathname.endsWith('/next')) {
		return Response.json({
			contents: {
				twoColumnWatchNextResults: {
					results: { results: { contents: [] } },
					secondaryResults: { secondaryResults: { results: [{ lockupViewModel: related }] } },
				},
			},
		})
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

const { fetch: realFetch } = globalThis

globalThis.fetch = Object.assign(
	async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init)

		const url = new URL(request.url)

		return url.origin === env.SOUSVIDE_DEARROW_URL
			? realFetch(request)
			: answer(url, await request.text())
	},
	{ preconnect: realFetch.preconnect },
)
