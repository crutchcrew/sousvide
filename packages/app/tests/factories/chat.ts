import { Factory } from 'fishery'

import type { ChatMessage, ChatPage } from '#/features/chat/shared/chat'

export const chatMessageFactory = Factory.define<ChatMessage>(({ sequence }) => ({
	kind: 'message',
	id: `message-${sequence}`,
	author: { channelId: `UCchat${sequence}`, name: `@viewer-${sequence}`, avatarUrl: null },
	runs: [{ text: `Message ${sequence}` }],
	amount: null,
	offsetMs: null,
}))

export const chatPageFactory = Factory.define<ChatPage>(({ sequence }) => ({
	items: [],
	nextCursor: `cursor-${sequence}`,
	waitMs: 5000,
}))
