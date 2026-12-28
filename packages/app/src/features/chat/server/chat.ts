import { Utils } from 'youtubei.js'

import { recordYoutubeRequest } from '#/server/cache'
import { encodeCursor } from '#/server/cursor'
import { authorThumbnails } from '#/server/invidious/urls'
import type { VideoUrlOptions } from '#/server/invidious/video-formats'
import { chatCursor, type ChatStart } from '#/server/live-chat'
import { CircuitOpenError, guard, isUpstreamFailure } from '#/server/upstream'
import { withTimeout, youtube, YOUTUBE_DEFAULT_TIMEOUT_MS } from '#/server/youtube'

import type { ChatItem, ChatPage } from '../shared/chat'
import { parseChat, type ParsedChat } from './parse-chat'

type ImageOptions = Pick<VideoUrlOptions, 'origin' | 'now'>

const IMAGE_SIZE = 48

const IMAGE_HOST = /^yt\d\.(?:ggpht|googleusercontent)\.com$/u

/**
 * One page of a chat from YouTube, never cached: a live one is new every time, and a replay is read
 * once per viewer. `offsetMs` is where the viewer is in the video, for a replay.
 */
export async function loadChat(
	{ token, isReplay }: ChatStart,
	offsetMs: number,
): Promise<ParsedChat> {
	/* A circuit of its own, so a failing chat never stops the pages that browse YouTube. */
	const response = await guard('innertube-chat', async () => {
		const innertube = await youtube()

		recordYoutubeRequest()

		return withTimeout(
			isReplay
				? innertube.actions.execute('live_chat/get_live_chat_replay', {
						continuation: token,
						currentPlayerState: { playerOffsetMs: `${offsetMs}` },
						parse: false,
					})
				: innertube.actions.execute('live_chat/get_live_chat', {
						continuation: token,
						parse: false,
					}),
			YOUTUBE_DEFAULT_TIMEOUT_MS,
		)
	})

	return parseChat(response.data, isReplay)
}

/** Only YouTube's own picture hosts are signed: `/ggpht/` fetches the path from one of them. */
function signedImage(url: string | null, { origin, now }: ImageOptions): string | null {
	if (url === null || !URL.canParse(url) || !IMAGE_HOST.test(new URL(url).hostname)) {
		return null
	}

	/* The size YouTube asked for: `=s64-c-k…` for an avatar, `=w48-h48-c-k-nd` for an emoji. */
	const path = new URL(url).pathname.replace(/[=][^/]*$/u, '')

	return authorThumbnails(origin, path, now).find(({ width }) => width === IMAGE_SIZE)?.url ?? null
}

function nativeItem(item: ChatItem, options: ImageOptions): ChatItem {
	if (item.kind === 'removal') {
		return item
	}

	return {
		...item,
		author: { ...item.author, avatarUrl: signedImage(item.author.avatarUrl, options) },
		runs: item.runs.map((run) => {
			const emojiUrl = signedImage(run.emojiUrl ?? null, options)

			return emojiUrl === null ? { text: run.text } : { text: run.text, emojiUrl }
		}),
	}
}

/** A page as the API serves it: signed images, and a cursor in place of YouTube's token. */
export function nativeChat(
	videoId: string,
	{ items, nextToken, waitMs }: ParsedChat,
	{ isReplay, ...options }: ImageOptions & { isReplay: boolean },
): ChatPage {
	return {
		items: items.map((item) => nativeItem(item, options)),
		nextCursor:
			nextToken === null ? null : encodeCursor(chatCursor(videoId), { token: nextToken, isReplay }),
		waitMs,
	}
}

// oxlint-disable-next-line eslint/prefer-named-capture-group -- Only the status is read.
const STATUS = /\bstatus code (\d{3})\b/iu

/**
 * What a failed `loadChat` means to a client: `busy` while YouTube limits or fails us, which passes,
 * `refused` for a token YouTube doesn't take, and null for anything else, which is ours. youtubei.js
 * has no typed HTTP error: the status sits in the message.
 */
export function chatFailure(error: Error): 'busy' | 'refused' | null {
	if (error instanceof CircuitOpenError || isUpstreamFailure(error)) {
		return 'busy'
	}

	const status =
		error instanceof Utils.InnertubeError ? Number(STATUS.exec(error.message)?.[1]) : Number.NaN

	if (status === 403 || status === 429) {
		return 'busy'
	}

	return status === 400 || status === 404 ? 'refused' : null
}
