import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

import type { CommentData } from '#/features/comments/server/comments'

export const commentDataFactory = Factory.define<CommentData>(({ sequence }) => {
	const content = faker.lorem.sentence()

	return {
		commentId: `Ugx${`${sequence}`.padStart(8, '0')}`,
		author: `@${faker.internet.username()}`,
		authorId: `UC${`${sequence}`.padStart(22, '0')}`,
		authorHandle: null,
		authorImage: null,
		verified: false,
		authorIsChannelOwner: false,
		sponsorIconUrl: null,
		likeCount: '0',
		creatorHeart: null,
		hearted: false,
		isPinned: false,
		content,
		runs: [{ text: content }],
		publishedText: '2 days ago',
		publishedAt: null,
		replies: null,
	}
})
