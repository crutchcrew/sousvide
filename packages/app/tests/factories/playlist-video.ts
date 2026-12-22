import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'
import type { YTNodes } from 'youtubei.js'

import { playlistVideosTable } from '#/server/db/schema/library'
import type { PlaylistVideoRow } from '#/server/library'

import type { DbFactoryParams } from './db'

const BASE_62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

const KEYS = 62 ** 4

/**
 * A valid `playlist_videos.rank` for a seeded row: a later `order` sorts nearer the top, as a later
 * add does, so rows created in sequence list newest first. Distinct for orders under 62^4.
 */
export function seedRank(order: number): string {
	const n = KEYS - 1 - (order % KEYS)

	return `d${[238_328, 3844, 62, 1].map((divisor) => BASE_62[Math.floor(n / divisor) % 62]).join('')}`
}

/** A valid `playlist_videos.indexId` for a seeded row: 16 uppercase hex digits, distinct per order. */
export function seedIndexId(order: number): string {
	return order.toString(16).toUpperCase().padStart(16, '0')
}

export const playlistVideoFactory = Factory.define<
	typeof playlistVideosTable.$inferSelect,
	DbFactoryParams<typeof playlistVideosTable.$inferSelect>
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('playlistVideoFactory.create requires a db transient')
		}

		return db.insert(playlistVideosTable).values(row).returning().get()
	})

	return {
		playlistId: `${sequence}`.padStart(16, '0'),
		videoId: `${sequence}`.padStart(11, '0'),
		rank: seedRank(sequence),
		indexId: seedIndexId(sequence),
		addedAt: new Date(Date.UTC(2026, 0, 1) + sequence),
		progress: null,
		progressAt: null,

		...transientParams.attributes?.(sequence),
	}
})

export const playlistVideoRowFactory = Factory.define<PlaylistVideoRow>(({ sequence }) => ({
	videoId: `${sequence}`.padStart(11, '0'),
	rank: seedRank(sequence),
	indexId: seedIndexId(sequence),
	addedAt: new Date(Date.UTC(2026, 0, 1) + sequence),
	progress: null,
	title: null,
	channelId: null,
	channelTitle: null,
	duration: null,
	views: null,
	type: 'video',
	publishedAt: null,
	scheduledAt: null,
	startedAt: null,
	membersOnly: false,
	unavailable: false,
	updatedAt: null,
}))

interface PlaylistVideoParams {
	videoId?: string
	title?: string
	isPlayable?: boolean
	channelId?: string
	channelName?: string
	durationSeconds?: number
	/** The 1-based position YouTube prints. */
	position?: number
}

interface PlaylistVideoRaw {
	playlistVideoRenderer: ConstructorParameters<typeof YTNodes.PlaylistVideo>[0]
}

export const playlistVideoRawFactory = Factory.define<PlaylistVideoRaw, PlaylistVideoParams>(
	({ sequence, transientParams }) => {
		const videoId = transientParams.videoId ?? `${sequence}`.padStart(11, '0')
		const title = transientParams.title ?? faker.lorem.sentence()
		const channelId = transientParams.channelId ?? `UC${`${sequence}`.padStart(22, '0')}`
		const channelName = transientParams.channelName ?? faker.company.name()

		return {
			playlistVideoRenderer: {
				videoId,
				index: { simpleText: `${transientParams.position ?? sequence}` },
				title: { runs: [{ text: title }], accessibility: { accessibilityData: { label: title } } },
				isPlayable: transientParams.isPlayable ?? true,
				shortBylineText: {
					runs: [
						{
							text: channelName,
							navigationEndpoint: {
								browseEndpoint: { browseId: channelId, canonicalBaseUrl: `/@${channelName}` },
							},
						},
					],
				},
				lengthSeconds: `${transientParams.durationSeconds ?? 60}`,
			},
		}
	},
)
