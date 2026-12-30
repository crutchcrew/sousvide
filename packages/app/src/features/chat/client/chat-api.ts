import * as v from 'valibot'

import { ticketHeaders } from '#/lib/playback-ticket'

import type { ChatPage } from '../shared/chat'

export type ChatResult =
	| { kind: 'ok'; page: ChatPage }
	/* A rate limit, ours or YouTube's. `retryAfter` is in seconds. */
	| { kind: 'busy'; retryAfter: number }
	| { kind: 'failed' }

export interface ChatRequest {
	cursor: string
	/** Where the viewer is in the video, for a replay. */
	timeMs: number | null
	signal: AbortSignal
}

export type FetchChat = (videoId: string, request: ChatRequest) => Promise<ChatResult>

const DEFAULT_RETRY_AFTER_SECONDS = 30

const run = v.object({ text: v.string(), emojiUrl: v.optional(v.string()) })

const author = v.object({
	channelId: v.string(),
	name: v.string(),
	avatarUrl: v.nullable(v.string()),
})

const message = v.object({
	kind: v.literal('message'),
	id: v.string(),
	author,
	runs: v.array(run),
	amount: v.nullable(v.string()),
	offsetMs: v.nullable(v.number()),
})

const removal = v.object({
	kind: v.literal('removal'),
	messageId: v.nullable(v.string()),
	channelId: v.nullable(v.string()),
	offsetMs: v.nullable(v.number()),
})

const item = v.variant('kind', [message, removal])

const chatPage = v.object({
	items: v.array(item),
	nextCursor: v.nullable(v.string()),
	waitMs: v.number(),
})

/**
 * One page of a video's chat. Never throws: a rate limit is `busy`, everything else that goes wrong is
 * `failed`, a cancelled request included, whose caller has stopped listening.
 */
export async function fetchChat(
	videoId: string,
	{ cursor, timeMs, signal }: ChatRequest,
): Promise<ChatResult> {
	const query = new URLSearchParams({ cursor })

	if (timeMs !== null) {
		query.set('t', `${Math.max(0, Math.floor(timeMs))}`)
	}

	try {
		/* With the page's playback ticket, so a visitor's chat does not spend the page budget. */
		const response = await fetch(`/api/watch/${encodeURIComponent(videoId)}/chat?${query}`, {
			signal,
			headers: ticketHeaders(),
		})

		if (response.status === 429 || response.status === 503) {
			const seconds = Number(response.headers.get('Retry-After') ?? Number.NaN)

			return {
				kind: 'busy',
				retryAfter: seconds > 0 ? seconds : DEFAULT_RETRY_AFTER_SECONDS,
			}
		}

		const page = v.safeParse(chatPage, response.ok ? await response.json() : null)

		return page.success ? { kind: 'ok', page: page.output } : { kind: 'failed' }
	} catch {
		return { kind: 'failed' }
	}
}
