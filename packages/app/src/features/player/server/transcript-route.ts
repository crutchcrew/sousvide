import { invariant } from '@crutchcrew/invariant'
import type { TranscriptCue, TranscriptTrack } from '@sousvide/player/transcript'
import type { APIRoute } from 'astro'

import type { TranscriptResponse } from '#/lib/transcript'
import { cachedFor } from '#/server/cache'
import { HttpError, route, videoIdParam } from '#/server/http'
import { badRequest, youtubeRateLimited } from '#/server/native-api'
import { getVideoDocument, type VideoDocument } from '#/server/video-document'

import { nativePlayerLimited } from './route-helpers'
import { fetchTranscriptCues, TranscriptRateLimitedError } from './transcript'

type CaptionTrack = VideoDocument['captionTracks'][number]

const TRANSCRIPT_TTL_MS = 6 * 60 * 60_000

/** An empty transcript is worth asking for again soon: it may be a PO token or a caption that was not ready. */
const EMPTY_TRANSCRIPT_TTL_MS = 5 * 60_000

const LANGUAGE_CODE = /^[A-Za-z0-9_-]{1,35}$/u

interface TrackRequest {
	lang: string
	/** `'asr'` picks the auto-generated track; null picks the manual track first, else the first track. */
	kind: string | null
}

/** The requested language, else the first manual track, else the first track. */
function chooseTrack<T extends TranscriptTrack>(
	tracks: T[],
	request: TrackRequest | null,
): T | undefined {
	if (request === null) {
		return tracks.find((track) => track.kind !== 'asr') ?? tracks[0]
	}

	const inLanguage = tracks.filter((track) => track.languageCode === request.lang)

	if (request.kind !== null) {
		return inLanguage.find((track) => track.kind === request.kind)
	}

	return inLanguage.find((track) => track.kind !== 'asr') ?? inLanguage[0]
}

function requestedTrack(url: URL): TrackRequest | null {
	const lang = url.searchParams.get('lang')
	const kind = url.searchParams.get('kind')

	if (kind !== null && kind !== 'asr') {
		throw badRequest('Invalid kind')
	}

	if (lang === null) {
		if (kind !== null) {
			throw badRequest('kind needs lang')
		}

		return null
	}

	if (!LANGUAGE_CODE.test(lang)) {
		throw badRequest('Invalid language')
	}

	return { lang, kind }
}

async function videoDocument(videoId: string) {
	try {
		return await getVideoDocument(videoId)
	} catch (error) {
		if (error instanceof HttpError) {
			throw error
		}

		invariant.error(`transcript: video ${videoId} failed`, error)

		throw new HttpError(502, 'UPSTREAM', 'Video unavailable')
	}
}

/** The track's cues, from the cache unless the video is live (its captions are still growing). */
// oxlint-disable-next-line typescript/promise-function-async
function loadCues(videoId: string, source: CaptionTrack, live: boolean): Promise<TranscriptCue[]> {
	// oxlint-disable-next-line eslint/func-style, typescript/promise-function-async -- Passed to the cache as the loader.
	const fetchCues = () => fetchTranscriptCues(videoId, source.baseUrl)

	if (live) {
		return fetchCues()
	}

	return cachedFor(
		`transcript:${videoId}:${source.languageCode}:${source.kind}`,
		(cues) => (cues.length === 0 ? EMPTY_TRANSCRIPT_TTL_MS : TRANSCRIPT_TTL_MS),
		fetchCues,
	)
}

/**
 * `GET /api/watch/<id>/transcript`: `{ tracks, track, cues }`, the caption tracks of the video and the
 * cues of one of them (`lang` is a track's language code, `kind=asr` picks the auto-generated one; default the first manual track, else the first).
 * 404 when the video has no captions or none in `lang`, 503 with `Retry-After` while YouTube rate limits,
 * 502 for other upstream failures. Cues are cached for 6 h per track, except for live streams; the signed
 * caption URL never leaves the server.
 */
export const transcript: APIRoute = route.public(
	async ({ params, request, locals, clientAddress, url }) => {
		const videoId = videoIdParam(params.id)
		const wanted = requestedTrack(url)

		const limited = nativePlayerLimited({ request, user: locals.user, clientAddress })

		if (limited) {
			return limited
		}

		const document = await videoDocument(videoId)

		const source = chooseTrack(document.captionTracks, wanted)

		if (!source) {
			throw new HttpError(404, 'NOT_FOUND', 'This video has no transcript')
		}

		const tracks = document.captionTracks.map(({ languageCode, name, kind }) => ({
			languageCode,
			name,
			kind,
		}))

		const track = { languageCode: source.languageCode, name: source.name, kind: source.kind }

		try {
			const cues = await loadCues(videoId, source, document.liveNow)
			const body: TranscriptResponse = { tracks, track, cues }

			return Response.json(body)
		} catch (error) {
			if (error instanceof TranscriptRateLimitedError) {
				return youtubeRateLimited()
			}

			invariant.error(`transcript: ${videoId} ${track.languageCode} failed`, error)

			throw new HttpError(502, 'UPSTREAM', 'Transcript unavailable')
		}
	},
)
