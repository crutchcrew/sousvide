/*
 * Preloaded into the `perf:load` server (`bun --preload`). YouTube answers from fixtures, and no
 * `fetch` leaves the machine, so the watch page and `/api/v1/videos/:id` render the seeded video for
 * real and their latency doesn't depend on YouTube. Only the seeded video's `/player` and `/next`
 * have fixtures. Every other `fetch` to another host fails as if the network were down: the session
 * bootstrap, the channel page, PO tokens and Return YouTube Dislike take their offline paths.
 */
import { env } from 'bun'

import { invariant } from '@crutchcrew/invariant'

import { youtubeLockupFactory } from '#tests/factories/youtube'

import { seededChannelId, seededVideoId } from './seed'

const relatedCount = 20

/*
 * PO tokens and media go through `node:https`, which the `fetch` below doesn't cover: a proxy that
 * refuses connections keeps those on this machine too.
 */
env.SOUSVIDE_YOUTUBE_PROXY = 'http://127.0.0.1:9'

const player = {
	playabilityStatus: { status: 'OK' },
	videoDetails: {
		videoId: seededVideoId,
		title: 'Performance video 0',
		author: 'Performance channel 0',
		channelId: seededChannelId,
		lengthSeconds: '600',
		viewCount: '1000',
		keywords: ['performance'],
		allowRatings: true,
		shortDescription: 'Synthetic performance video',
	},
	streamingData: {
		adaptiveFormats: [
			{
				itag: 137,
				mimeType: 'video/mp4; codecs="avc1.640028"',
				url: `https://rr1.googlevideo.com/videoplayback?itag=137&id=${seededVideoId}&sig=perf&expire=4000000000`,
				width: 1920,
				height: 1080,
				bitrate: 2_000_000,
			},
		],
	},
}

/* The owner row and a full related column, as a watch page normally shows. */
const next = {
	contents: {
		twoColumnWatchNextResults: {
			results: {
				results: {
					contents: [
						{
							videoSecondaryInfoRenderer: {
								owner: {
									videoOwnerRenderer: {
										title: { runs: [{ text: 'Performance channel 0' }] },
										subscriberCountText: { simpleText: '1K subscribers' },
										thumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/perf-channel-0' }] },
									},
								},
							},
						},
					],
				},
			},
			secondaryResults: {
				secondaryResults: {
					// The first video of channels 1 to 20: an id ending in 0 is a valid YouTube id.
					results: Array.from({ length: relatedCount }, (_, index) => {
						const channel = index + 1
						const id = `perf${`${channel * 20}`.padStart(7, '0')}`

						return youtubeLockupFactory.build(
							{},
							{
								transient: {
									id,
									title: `Performance video ${channel * 20}`,
									durationText: '10:00',
									metadataParts: [`Performance channel ${channel}`, '1K views', '2 days ago'],
									metadataBrowseEndpoints: [{ browseId: `UC${`${channel}`.padStart(22, '0')}` }],
									thumbnailUrls: [`https://i.ytimg.com/vi/${id}/hqdefault.jpg`],
								},
							},
						)
					}),
				},
			},
		},
	},
}

/** The InnerTube endpoint and video of a request youtubei.js makes. */
async function innertubeCall(
	input: RequestInfo | URL,
	init: RequestInit | undefined,
): Promise<{ endpoint: string; videoId: unknown } | null> {
	const url = new URL(input instanceof Request ? input.url : input)
	const endpoint = /\/youtubei\/v1\/(?<name>player|next)$/u.exec(url.pathname)?.groups?.name

	if (endpoint === undefined) {
		return null
	}

	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- youtubei.js passes its JSON body as a string.
	const body = typeof init?.body === 'string' ? init.body : await new Request(input).text()
	// SAFETY: videoId is only compared with the seeded id, so any other shape just gets no fixture.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON.parse returns any.
	const { videoId } = JSON.parse(body) as { videoId?: unknown }

	return { endpoint, videoId }
}

const refused = new Set<string>()

const { fetch: networkFetch } = globalThis

async function offlineFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const url = new URL(input instanceof Request ? input.url : input)

	if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
		return networkFetch(input, init)
	}

	const call = await innertubeCall(input, init)

	if (call?.videoId === seededVideoId) {
		return Response.json(call.endpoint === 'player' ? player : next)
	}

	if (!refused.has(url.origin)) {
		refused.add(url.origin)
		invariant.warn(`[perf] offline: refused ${url.origin}`)
	}

	throw new TypeError(`perf: offline, ${url.href} has no fixture`)
}

globalThis.fetch = Object.assign(offlineFetch, { preconnect: networkFetch.preconnect })
