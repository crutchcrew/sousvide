import { type } from 'arktype'
import { YT, YTNodes, type Helpers } from 'youtubei.js'

import { recordYoutubeRequest } from '#/server/cache'
import { cursorKind, type CursorKind } from '#/server/cursor'
import { guard } from '#/server/upstream'
import { withTimeout, youtube, YOUTUBE_DEFAULT_TIMEOUT_MS } from '#/server/youtube'

/* The cursor of the playlist page: YouTube's own token for the next items. */
const tokenSchema = type({ token: '1 <= string <= 4096' })

export function continuationCursor(id: string): CursorKind<typeof tokenSchema> {
	return cursorKind(`playlist-continuation:${id}`, tokenSchema)
}

/** The items a continuation token stands for. */
// oxlint-disable-next-line typescript/promise-function-async
export function fetchContinuationFromYoutube(token: string): Promise<YT.Playlist> {
	return guard(
		'innertube-browse',
		// oxlint-disable-next-line typescript/promise-function-async
		() => {
			recordYoutubeRequest()

			return withTimeout(
				(async () => {
					const { actions } = await youtube()
					const page = await actions.execute('/browse', { continuation: token, parse: true })

					return new YT.Playlist(actions, page, true)
				})(),
				YOUTUBE_DEFAULT_TIMEOUT_MS,
			)
		},
		{ retry: true },
	)
}

/* The token itself, or a list of commands that ends with the one that carries it. */
const continuationPayload = type({ token: 'string' }).or({
	commands: type({ 'continuationCommand?': { token: 'string' } }).array(),
})

/** The token `Playlist#getContinuation` would send, which youtubei.js keeps to itself; null on the last page. */
export function continuationToken(playlist: YT.Playlist): string | null {
	if (!playlist.has_continuation) {
		return null
	}

	const { page } = playlist

	const memos = [
		page.contents_memo,
		page.on_response_received_actions_memo,
		page.on_response_received_endpoints_memo,
	].filter((memo) => memo !== undefined)

	// One directly in the section list continues the sections, not the videos.
	const sections: readonly Helpers.YTNode[] =
		memos.flatMap((memo) => memo.getType(YTNodes.SectionList)).at(0)?.contents ?? []

	const item = memos
		.flatMap((memo) => memo.getType(YTNodes.ContinuationItem, YTNodes.ContinuationItemView))
		.find((node) => !sections.includes(node))

	const payload = continuationPayload(item?.endpoint.payload)

	if (payload instanceof type.errors) {
		return null
	}

	return 'token' in payload
		? payload.token
		: (payload.commands.at(-1)?.continuationCommand?.token ?? null)
}
