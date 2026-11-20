import { parseJson3, type TranscriptCue } from '#/lib/transcript'
import { recordYoutubeRequest } from '#/server/cache'
import { guard, UpstreamHttpError } from '#/server/upstream'
import { upstreamFetch } from '#/server/upstream-fetch'
import { withTimeout, YOUTUBE_DEFAULT_TIMEOUT_MS } from '#/server/youtube'

import { mintPoToken } from './po-token'

/** YouTube answered 429 for a caption request: the caller should back off, not retry at once. */
export class TranscriptRateLimitedError extends Error {
	public constructor() {
		super('YouTube is rate limiting caption requests')
		this.name = 'TranscriptRateLimitedError'
	}
}

/** Experiment flags in a track URL's `exp` param that make YouTube demand a PO token for the captions. */
const PO_TOKEN_EXPERIMENTS = ['xpe', 'xpv']

function timedtextUrl(baseUrl: string): URL {
	const url = new URL(baseUrl)

	// The URL comes from a player response, but it is fetched from this server, so it must stay on YouTube's caption endpoint.
	if (
		url.protocol !== 'https:' ||
		!['www.youtube.com', 'youtube.com'].includes(url.hostname) ||
		url.pathname !== '/api/timedtext' ||
		url.port !== '' ||
		url.username !== '' ||
		url.password !== ''
	) {
		throw new Error('Invalid caption URL')
	}

	url.searchParams.set('fmt', 'json3')
	url.searchParams.delete('xosf')

	return url
}

function wantsPoToken(url: URL): boolean {
	const experiments = url.searchParams.get('exp') ?? ''

	return PO_TOKEN_EXPERIMENTS.some((flag) => experiments.includes(flag))
}

async function readBody(url: URL): Promise<string> {
	const response = await upstreamFetch(url, {
		method: 'GET',
		headers: new Headers(),
		signal: AbortSignal.timeout(YOUTUBE_DEFAULT_TIMEOUT_MS),
	})

	if (response.status === 429) {
		await response.body?.cancel()
		throw new TranscriptRateLimitedError()
	}

	if (!response.ok) {
		await response.body?.cancel()
		throw new UpstreamHttpError(response.status)
	}

	return response.text()
}

async function requestBody(videoId: string, source: URL, withPoToken: boolean): Promise<string> {
	const url = new URL(source)

	if (withPoToken) {
		url.searchParams.set('pot', await mintPoToken(videoId))
		url.searchParams.set('potc', '1')
		url.searchParams.set('c', source.searchParams.get('c') ?? 'WEB')
	}

	recordYoutubeRequest()

	// oxlint-disable-next-line typescript/promise-function-async
	return guard('timedtext', () => withTimeout(readBody(url), YOUTUBE_DEFAULT_TIMEOUT_MS))
}

/**
 * The cues of one caption track (`baseUrl` from the video document), as `json3`. A URL flagged for a
 * PO token gets one up front; an unflagged one that answers 200 with an empty body is retried once
 * with a token, since YouTube signals the requirement that way too. Throws `TranscriptRateLimitedError`
 * on a 429. A body that is empty even with a token, or not JSON, is an empty transcript.
 */
export async function fetchTranscriptCues(
	videoId: string,
	baseUrl: string,
): Promise<TranscriptCue[]> {
	const url = timedtextUrl(baseUrl)
	const flagged = wantsPoToken(url)
	let body = await requestBody(videoId, url, flagged)

	if (body.trim() === '' && !flagged) {
		body = await requestBody(videoId, url, true)
	}

	if (body.trim() === '') {
		return []
	}

	try {
		const parsed: unknown = JSON.parse(body)

		return parseJson3(parsed)
	} catch {
		return []
	}
}
