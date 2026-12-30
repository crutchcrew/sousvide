import { type } from 'arktype'

import { cursorKind, encodeCursor, type CursorKind } from './cursor'
import { object, text } from './video-document-next'
import type { JsonObject } from './video-document-types'

/** Where a video's chat starts: YouTube's first token, and whether it is a replay or a stream's own chat. */
export interface ChatStart {
	token: string
	isReplay: boolean
}

const chatSchema = type({ token: /^[\w%=-]{1,2048}$/u, isReplay: 'boolean' })

/**
 * The cursor of one video's chat: YouTube's token and which of its two endpoints takes it. The kind
 * names the video, so another video's cursor is refused.
 */
export function chatCursor(videoId: string): CursorKind<typeof chatSchema> {
	return cursorKind(`chat:${videoId}`, chatSchema)
}

/**
 * The chat of a raw `/next` response: the one the page opens with, which is Top chat. Null for a
 * video without a chat, with the chat turned off, and for a past stream that has no replay.
 */
export function parseChatStart(next: JsonObject): ChatStart | null {
	const { conversationBar } = object(object(next.contents).twoColumnWatchNextResults)
	const chat = object(object(conversationBar).liveChatRenderer)
	const first = Array.isArray(chat.continuations) ? object(chat.continuations.at(0)) : {}

	const start = chatSchema({
		token: text(object(first.reloadContinuationData).continuation),
		isReplay: chat.isReplay === true,
	})

	return start instanceof type.errors ? null : start
}

/** The chat a watch page shows: a live stream's own, or a past one's replay; null while neither fits. */
export function chatOf(
	videoId: string,
	{ liveNow, chat }: { liveNow: boolean; chat: ChatStart | null },
): { isReplay: boolean; cursor: string } | null {
	/* A stream that has just started or ended can come with the other kind's token, and a waiting room's chat isn't shown. */
	return chat === null || chat.isReplay === liveNow
		? null
		: { isReplay: chat.isReplay, cursor: encodeCursor(chatCursor(videoId), chat) }
}
