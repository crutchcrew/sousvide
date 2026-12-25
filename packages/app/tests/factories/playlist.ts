import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'
import { Misc, type YT } from 'youtubei.js'

import { PLAYLIST_KINDS, playlistsTable, systemPlaylists } from '#/server/db/schema/library'

import type { DbFactoryParams } from './db'

export const playlistFactory = Factory.define<
	typeof playlistsTable.$inferSelect,
	DbFactoryParams<typeof playlistsTable.$inferSelect> & { systemUserId?: string }
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('playlistFactory.create requires a db transient')
		}

		return db.insert(playlistsTable).values(row).returning().get()
	})

	return {
		id: `${sequence}`.padStart(16, '0'),
		userId: `${sequence}`.padStart(16, '0'),
		kind: null,
		title: faker.lorem.sentence(),
		description: '',
		privacy: 'private',
		videoCount: 0,
		createdAt: new Date(Date.UTC(2026, 0, 1) + sequence),
		updatedAt: new Date(Date.UTC(2026, 0, 1) + sequence),

		...transientParams.attributes?.(sequence),
		// oxlint-disable-next-line typescript/strict-boolean-expressions, anti-slop/no-conditional-empty-object-spread
		...(transientParams.systemUserId
			? systemPlaylists(transientParams.systemUserId)[(sequence - 1) % PLAYLIST_KINDS.length]
			: {}),
	}
})

// The parser needs real renderer input, rather than a plain application video row.
interface YoutubePlaylistParams {
	title?: string
	author?: string
	totalItems?: number
	items?: unknown[]
	authorId?: string
	description?: string
	views?: string
	lastUpdated?: string
	thumbnailUrl?: string
	/** Items of the next chunk; omit for the last chunk. */
	next?: YT.Playlist
}

export const youtubePlaylistFactory = Factory.define<YT.Playlist, YoutubePlaylistParams>(
	({ transientParams }) =>
		// oxlint-disable-next-line anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
		({
			info: {
				title: transientParams.title ?? faker.lorem.sentence(),
				author: new Misc.Author(
					{ simpleText: transientParams.author ?? faker.company.name() },
					undefined,
					undefined,
					transientParams.authorId,
				),
				description: transientParams.description,
				total_items: `${transientParams.totalItems ?? 0}`,
				views: transientParams.views ?? 'No views',
				last_updated: transientParams.lastUpdated ?? 'Updated today',
				thumbnails:
					transientParams.thumbnailUrl === undefined ? [] : [{ url: transientParams.thumbnailUrl }],
				subtitle: null,
			},
			items: transientParams.items ?? [],
			page: {},
			has_continuation: transientParams.next !== undefined,
			next: transientParams.next,
		}) as unknown as YT.Playlist,
)
