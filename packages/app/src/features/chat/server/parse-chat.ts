import { object, text } from '#/server/video-document-next'
import type { JsonObject, JsonValue } from '#/server/video-document-types'

import type { ChatItem, ChatMessage, ChatRun } from '../shared/chat'

const MIN_WAIT_MS = 1000

const MAX_WAIT_MS = 20_000

/** What YouTube's own page waits when a response names no time: a replay's never does. */
const DEFAULT_WAIT_MS = 5000

/** One response of `get_live_chat` or `get_live_chat_replay`, with YouTube's token and image URLs. */
export interface ParsedChat {
	items: ChatItem[]
	nextToken: string | null
	waitMs: number
}

function list(value: JsonValue | undefined): JsonObject[] {
	return Array.isArray(value) ? value.map((item) => object(item)) : []
}

function orNull(value: string): string | null {
	return value === '' ? null : value
}

/** The last thumbnail, which is the largest. */
function imageUrl(value: JsonValue | undefined): string | null {
	const largest = list(object(value).thumbnails).at(-1)

	return orNull(text(largest?.url))
}

/** YouTube draws a standard emoji as a picture too; its id is the character itself, so it stays text. */
function parseRun(run: JsonObject): ChatRun {
	const emoji = object(run.emoji)
	const url = emoji.isCustomEmoji === true ? imageUrl(emoji.image) : null

	if (url === null) {
		return { text: text(run.text) || (emoji.isCustomEmoji === true ? '' : text(emoji.emojiId)) }
	}

	const [shortcut] = Array.isArray(emoji.shortcuts) ? emoji.shortcuts : []

	return { text: text(shortcut), emojiUrl: url }
}

/** A text message or a Super Chat; null for the rest (memberships, stickers, YouTube's own notices). */
function parseMessage(item: JsonObject, offsetMs: number | null): ChatMessage | null {
	const paid = item.liveChatPaidMessageRenderer
	const node = object(paid ?? item.liveChatTextMessageRenderer)
	const id = text(node.id)

	if (id === '') {
		return null
	}

	return {
		kind: 'message',
		id,
		author: {
			channelId: text(node.authorExternalChannelId),
			name: text(node.authorName),
			avatarUrl: imageUrl(node.authorPhoto),
		},
		runs: list(object(node.message).runs)
			.map((run) => parseRun(run))
			.filter((run) => run.text !== '' || run.emojiUrl !== undefined),
		amount: paid === undefined ? null : text(node.purchaseAmountText),
		offsetMs,
	}
}

function removal(target: { messageId: string } | { channelId: string }, offsetMs: number | null) {
	return { kind: 'removal', messageId: null, channelId: null, ...target, offsetMs } as const
}

function parseAction(action: JsonObject, offsetMs: number | null): ChatItem[] {
	const replaced = object(action.replaceChatItemAction)

	const message = parseMessage(
		object(object(action.addChatItemAction).item ?? replaced.replacementItem),
		offsetMs,
	)

	/* Moderators remove, and a few clients still get the older pair that marks as deleted. */
	const messageId = text(
		object(action.removeChatItemAction ?? action.markChatItemAsDeletedAction).targetItemId ??
			replaced.targetItemId,
	)

	const channelId = text(
		object(action.removeChatItemByAuthorAction ?? action.markChatItemsByAuthorAsDeletedAction)
			.externalChannelId,
	)

	return [
		...(messageId === '' ? [] : [removal({ messageId }, offsetMs)]),
		...(channelId === '' ? [] : [removal({ channelId }, offsetMs)]),
		...(message === null ? [] : [message]),
	]
}

function parseReplayAction(action: JsonObject): ChatItem[] {
	const replay = object(action.replayChatItemAction)
	const offsetMs = Number(replay.videoOffsetTimeMsec)

	return Number.isFinite(offsetMs)
		? list(replay.actions).flatMap((inner) => parseAction(inner, offsetMs))
		: []
}

/** YouTube's `timeoutMs`, never less than a second and never more than twenty. */
export function clampWait(timeoutMs: JsonValue | undefined): number {
	const wait = Number(timeoutMs ?? DEFAULT_WAIT_MS)

	return Number.isFinite(wait)
		? Math.min(MAX_WAIT_MS, Math.max(MIN_WAIT_MS, wait))
		: DEFAULT_WAIT_MS
}

export function parseChat(response: JsonObject, isReplay: boolean): ParsedChat {
	const chat = object(object(response.continuationContents).liveChatContinuation)
	const actions = list(chat.actions)

	/* A replay also names a token to seek with, which isn't the next page. */
	const kinds = isReplay
		? ['liveChatReplayContinuationData']
		: ['invalidationContinuationData', 'timedContinuationData', 'reloadContinuationData']

	const next = list(chat.continuations)
		.flatMap((continuation) => kinds.map((kind) => object(continuation[kind])))
		.find((data) => text(data.continuation) !== '')

	return {
		items: isReplay
			? actions.flatMap((action) => parseReplayAction(action))
			: actions.flatMap((action) => parseAction(action, null)),
		nextToken: next === undefined ? null : text(next.continuation),
		waitMs: clampWait(next?.timeoutMs),
	}
}
