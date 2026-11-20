import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

import type { NativeComment, NativeComments } from '#/features/comments/shared/comments'

export const nativeCommentFactory = Factory.define<NativeComment>(({ sequence }) => {
	const text = faker.lorem.sentence()

	return {
		id: `Ugx${`${sequence}`.padStart(8, '0')}`,
		author: {
			channelId: `UC${`${sequence}`.padStart(22, '0')}`,
			handle: faker.internet.username(),
			name: faker.person.firstName(),
			avatarUrl: null,
			isVerified: false,
		},
		isChannelOwner: false,
		isPinned: false,
		isHearted: false,
		isMember: false,
		text,
		runs: [{ text }],
		publishedText: '2 days ago',
		published: null,
		isEdited: false,
		likeCount: 0,
		replyCount: 0,
		repliesCursor: null,
	}
})

export const nativeCommentsFactory = Factory.define<NativeComments>(() => ({
	commentsDisabled: false,
	commentCount: null,
	comments: [],
	nextCursor: null,
}))
