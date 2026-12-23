import { env, file } from 'bun'

import {
	continuationResponse,
	deniedPlaylistResponse,
	playlistResponse,
} from '#tests/factories/youtube-playlist-response'

/*
 * Loaded before the server of the YouTube playlist spec: answers InnerTube's `browse` with a made-up
 * playlist and refuses every other request, so nothing leaves the machine. Once the file
 * `E2E_PLAYLIST_WITHDRAWN` names exists, the playlist is private. Its tokens go on working then, the
 * worst case for a page that would trust one.
 */

async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const request = new Request(input, init)

	if (!new URL(request.url).pathname.endsWith('/youtubei/v1/browse')) {
		return new Response(null, { status: 503 })
	}

	// SAFETY: youtubei.js sends every `browse` as JSON, a continuation with its token.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
	const { continuation } = (await request.json()) as { continuation?: string }

	if (continuation !== undefined) {
		return Response.json(continuationResponse(continuation))
	}

	const withdrawn = await file(env.E2E_PLAYLIST_WITHDRAWN ?? '').exists()

	return Response.json(withdrawn ? deniedPlaylistResponse() : playlistResponse())
}

globalThis.fetch = Object.assign(answer, { preconnect: fetch.preconnect })
