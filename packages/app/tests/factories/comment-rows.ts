import { Factory } from 'fishery'

import {
	commentListItemsTable,
	commentListsTable,
	commentsTable,
} from '#/server/db/schema/comments'

import type { DbFactoryParams } from './db'

export const commentRowFactory = Factory.define<
	typeof commentsTable.$inferSelect,
	DbFactoryParams<typeof commentsTable.$inferSelect>
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('commentRowFactory.create requires a db transient')
		}

		return db.insert(commentsTable).values(row).returning().get()
	})

	return {
		id: `Ugx${`${sequence}`.padStart(8, '0')}`,
		videoId: 'dQw4w9WgXcQ',
		authorId: `UC${`${sequence}`.padStart(22, '0')}`,
		authorHandle: null,
		authorName: `@author${sequence}`,
		authorImage: null,
		verified: false,
		authorIsChannelOwner: false,
		sponsorIconUrl: null,
		likeCount: '0',
		creatorHeart: null,
		hearted: false,
		isPinned: false,
		content: `Comment ${sequence}`,
		runs: [{ text: `Comment ${sequence}` }],
		publishedText: '2 days ago',
		publishedAt: null,
		replyCount: null,
		repliesToken: null,
		fetchedAt: new Date(Date.UTC(2026, 0, 1)),

		...transientParams.attributes?.(sequence),
	}
})

export const commentListRowFactory = Factory.define<
	typeof commentListsTable.$inferSelect,
	DbFactoryParams<typeof commentListsTable.$inferSelect>
>(({ transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('commentListRowFactory.create requires a db transient')
		}

		return db.insert(commentListsTable).values(row).returning().get()
	})

	return {
		videoId: 'dQw4w9WgXcQ',
		list: 'top',
		commentCount: null,
		disabled: false,
		continuation: null,
		size: 0,
		fetchedAt: new Date(Date.UTC(2026, 0, 1)),

		...transientParams.attributes?.(0),
	}
})

export const commentListItemRowFactory = Factory.define<
	typeof commentListItemsTable.$inferSelect,
	DbFactoryParams<typeof commentListItemsTable.$inferSelect>
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('commentListItemRowFactory.create requires a db transient')
		}

		return db.insert(commentListItemsTable).values(row).returning().get()
	})

	return {
		videoId: 'dQw4w9WgXcQ',
		list: 'top',
		position: sequence - 1,
		commentId: `Ugx${`${sequence}`.padStart(8, '0')}`,

		...transientParams.attributes?.(sequence),
	}
})
