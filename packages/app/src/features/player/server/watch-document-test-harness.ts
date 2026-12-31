import { afterEach, beforeEach, mock, spyOn } from 'bun:test'

import type { ResolvedPlayback } from '@sousvide/player/playback'

import * as channels from '#/server/channel'
import * as dearrow from '#/server/dearrow'
import * as dislikeCounts from '#/server/dislikes'
import * as library from '#/server/library'
import * as sponsorblock from '#/server/sponsorblock'
import type { User } from '#/server/user'
import * as videos from '#/server/video'
import * as documents from '#/server/video-document'
import * as watchNext from '#/server/watch-next'
import { channelInfoFactory } from '#tests/factories/channel'
import { videoInfoFactory } from '#tests/factories/video'
import { documentPlayerFactory, recommendedVideoFactory } from '#tests/factories/video-document'

import type { WatchDocument } from '../api'
import * as liveViewers from './live-viewers'
import * as poTokens from './po-token'
import * as resolve from './resolve'
import { loadWatchDocument, type WatchOptions } from './watch-document'
import type { WatchFailure } from './watch-sources'

/* What the watch document specs share: every lookup the loader makes, spied with a plain video's answers. */
export const ORIGIN = 'https://video.example'

const NOW = 1_800_000_000

export const playback: ResolvedPlayback = {
	videoId: 'placeholder',
	mode: 'direct',
	protocol: 'dash',
	sources: ['dash', 'sabr'],
	manifest: { kind: 'mpd', mpd: '<MPD/>' },
	durationSecs: 60,
	live: null,
	drm: null,
	airplay: null,
	sabr: null,
	poToken: null,
	poTokenMinted: false,
}

export const progressiveFormat = {
	itag: 18,
	mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
	width: 640,
	height: 360,
	url: 'https://rr1.googlevideo.com/videoplayback?itag=18&id=abc&sig=xyz&expire=2000000000',
}

export const heatmap = {
	start: 0,
	end: 60,
	peak: { start: 30, end: 36 },
	markers: Array.from({ length: 10 }, (_, index) => ({ start: index * 6, intensity: index / 9 })),
}

export const segment = { id: 'a', category: 'sponsor', action: 'skip', start: 1, end: 2 } as const

interface Teaser {
	count: number
}

type Options = Partial<WatchOptions<Teaser>>

let sequence = 0

/** A lookup that settles when the test says so. */
export function deferred<Value>(): PromiseWithResolvers<Value> {
	return Promise.withResolvers<Value>()
}

function spyOnVideo(videoId: string): void {
	const document = documents.parseVideoDocument(
		documentPlayerFactory.build({
			videoDetails: { videoId, title: 'Transformers', lengthSeconds: '60', keywords: ['science'] },
			storyboards: {
				playerStoryboardSpecRenderer: {
					spec: 'https://i.ytimg.com/sb/abc/storyboard3_L$L/$N.jpg?sqp=x|48#27#100#10#10#0#default#rs$a|160#90#31#5#5#2000#M$M#rs$b',
				},
			},
		}),
		{},
		documentPlayerFactory.build({ streamingData: { formats: [progressiveFormat] } }),
	)

	spyOn(documents, 'getVideoDocument').mockResolvedValue({
		...document,
		authorVerified: true,
		recommended: recommendedVideoFactory.buildList(1, {
			videoId: 'related0001',
			author: 'Related author',
			viewCountText: '1.2K views',
		}),
	})

	spyOn(videos, 'getVideoInfo').mockResolvedValue(
		videoInfoFactory.build({
			id: videoId,
			title: 'Transformers',
			views: 1234,
			channelId: 'UC0000000000000000000000',
			channelName: 'Science',
			license: 'Creative Commons',
			familySafe: true,
		}),
	)

	spyOn(watchNext, 'getWatchNext').mockResolvedValue({
		chapters: [
			{ title: 'Intro', start: 0 },
			{ title: 'Attention', start: 30 },
		],
		likeCount: 99,
		aiLabel: true,
		heatmap,
		chat: null,
	})
}

function spyOnTheRest(videoId: string): void {
	spyOn(channels, 'getChannelInfo').mockResolvedValue(
		channelInfoFactory.build({
			id: 'UC0000000000000000000000',
			handle: 'science',
			displayName: 'Science',
			avatarUrl: 'https://yt3.ggpht.com/avatar=s88',
		}),
	)

	spyOn(channels, 'getChannelSubscribers').mockResolvedValue(5000)
	spyOn(dislikeCounts, 'getDislikeCount').mockResolvedValue(3)
	spyOn(sponsorblock, 'getSponsorBlockSegments').mockResolvedValue([segment])
	spyOn(dearrow, 'getDeArrowBranding').mockResolvedValue(new Map())
	spyOn(resolve, 'resolvePlayback').mockResolvedValue({ ...playback, videoId })
	spyOn(liveViewers, 'getLiveStatus').mockResolvedValue({ viewers: 42, title: 'Renamed' })
	spyOn(poTokens, 'warmUpPoTokens').mockReturnValue()

	spyOn(library, 'getVideoState').mockReturnValue({
		rating: 1,
		subscribed: true,
		watchLater: true,
		progress: 12,
		resumeAt: 12,
	})
}

/** Spies every lookup the watch document makes, with a plain video's answers. Restore with `mock.restore()`. */
export function spyOnWatchLookups(videoId: string): void {
	spyOnVideo(videoId)
	spyOnTheRest(videoId)
}

interface WatchDocumentTests {
	lookups: {
		playlists: ReturnType<typeof mock<() => string[]>>
		comments: ReturnType<typeof mock<() => Teaser | null>>
	}
	load: (viewer?: User | null, options?: Options) => Promise<WatchDocument<Teaser> | WatchFailure>
	/** The document, for a test that expects one. */
	loaded: (viewer?: User | null, options?: Options) => Promise<WatchDocument<Teaser>>
	/** The video of the running test. */
	videoId: () => string
}

/**
 * Call inside a `describe`: spies every lookup before each test and restores them after. Each test
 * gets a fresh video id, because the progressive format is cached by video.
 */
export function setupWatchDocumentTests(): WatchDocumentTests {
	let videoId = ''

	const lookups = {
		playlists: mock((): string[] => ['WL']),
		comments: mock((): Teaser | null => ({ count: 7 })),
	}

	beforeEach(() => {
		sequence += 1
		videoId = `watchdoc${`${sequence}`.padStart(3, '0')}`
		lookups.playlists.mockClear()
		lookups.comments.mockClear()
		spyOnWatchLookups(videoId)
	})

	afterEach(() => {
		mock.restore()
	})

	async function load(
		viewer: User | null = null,
		options: Options = {},
	): Promise<WatchDocument<Teaser> | WatchFailure> {
		const document = await loadWatchDocument(videoId, viewer, {
			origin: ORIGIN,
			now: NOW,
			lookups,
			...options,
		})

		return document
	}

	async function loaded(
		viewer: User | null = null,
		options: Options = {},
	): Promise<WatchDocument<Teaser>> {
		const document = await load(viewer, options)

		if (document === null || document === 'blocked' || document === 'upstream') {
			throw new Error(`no document: ${document}`)
		}

		return document
	}

	return { lookups, load, loaded, videoId: () => videoId }
}
