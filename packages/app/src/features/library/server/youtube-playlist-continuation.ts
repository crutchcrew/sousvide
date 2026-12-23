import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'
import { YT, YTNodes, type Helpers } from 'youtubei.js'

import type { SignedClaims } from '#/server/auth/signed-urls'
import { playlistCursorSigner } from '#/server/auth/token-service'
import { recordYoutubeRequest } from '#/server/cache'
import { cursorKind, decodeCursor, encodeCursor, type CursorKind } from '#/server/cursor'
import { HttpError } from '#/server/http'
import { guard } from '#/server/upstream'
import { withTimeout, youtube, YOUTUBE_DEFAULT_TIMEOUT_MS } from '#/server/youtube'

/** How long the link to a later page works. */
const CURSOR_TTL_SECONDS = 7 * 24 * 60 * 60

const cursorSchema = type({ token: '1 <= string <= 4096', exp: 'number.integer', sig: 'string' })

function continuationCursor(id: string): CursorKind<typeof cursorSchema> {
	return cursorKind(`playlist-continuation:${id}`, cursorSchema)
}

function claims(id: string, { token, exp }: { token: string; exp: number }): SignedClaims {
	return { exp, values: [id, token, exp] }
}

/**
 * The cursor of the page `token` leads to. It is signed, unlike other cursors: YouTube is asked
 * whether playlist `id` is still shared, which says nothing about a token of another playlist.
 */
export function encodeContinuation(id: string, token: string): string {
	const exp = Math.floor(Date.now() / 1000) + CURSOR_TTL_SECONDS
	const sig = playlistCursorSigner.sign(claims(id, { token, exp }))

	return encodeCursor(continuationCursor(id), { token, exp, sig })
}

/** The token in a cursor made for playlist `id`; 400 `INVALID_CURSOR` for any other, and for an expired one. */
export function decodeContinuation(id: string, cursor: string): string {
	const { token, exp, sig } = decodeCursor(continuationCursor(id), cursor)
	const now = Math.floor(Date.now() / 1000)

	if (!playlistCursorSigner.verify(claims(id, { token, exp }), sig, now)) {
		throw new HttpError(400, 'INVALID_CURSOR', 'Invalid cursor')
	}

	return token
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

const tokenPayload = type({ token: 'string' })

const wrappedPayload = type({
	commands: type({ 'continuationCommand?': tokenPayload }).array(),
})

/** The token a continuation carries, which YouTube can wrap in a list of commands, as the last one. */
function tokenOf({ endpoint }: { endpoint: YTNodes.NavigationEndpoint }): string | undefined {
	const wrapped = wrappedPayload(endpoint.payload)

	const plain = tokenPayload(
		wrapped instanceof type.errors
			? endpoint.payload
			: wrapped.commands.at(-1)?.continuationCommand,
	)

	return plain instanceof type.errors ? undefined : plain.token
}

/** The token `Playlist#getContinuation` would send, which youtubei.js keeps to itself; null on the last page. */
export function continuationToken(playlist: YT.Playlist): string | null {
	if (!playlist.has_continuation) {
		return null
	}

	// Not the videos' own: one directly in the section list continues the sections, one in the header its panels.
	const others = new Set<Helpers.YTNode>([
		...(playlist.memo.getType(YTNodes.SectionList).at(0)?.contents ?? []),
		...(playlist.page.header_memo?.getType(
			YTNodes.ContinuationItem,
			YTNodes.ContinuationItemView,
		) ?? []),
	])

	const item = playlist.memo
		.getType(YTNodes.ContinuationItem, YTNodes.ContinuationItemView)
		.find((node) => !others.has(node))

	const token = item && tokenOf(item)

	if (token === undefined) {
		// The videos at hand are worth more than an error page, but the list ends early.
		invariant.error('[playlist] YouTube sent a continuation without a token this server knows')
	}

	return token ?? null
}
