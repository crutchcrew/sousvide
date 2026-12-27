import { invariant } from '@crutchcrew/invariant'

import { hidesAiChannels } from '#/server/aislist'
import { HttpError } from '#/server/http'
import type { User } from '#/server/user'
import { getVideoInfo, UnavailableVideoError, type VideoInfo } from '#/server/video'
import { getVideoDocument, type VideoDocument } from '#/server/video-document'
import { NO_WATCH_NEXT, getWatchNext, type WatchNext } from '#/server/watch-next'
import { YoutubeBlockedError } from '#/server/youtube'

/** Why there is no watch document: YouTube's bot check, a YouTube failure, or (null) no such video. */
export type WatchFailure = 'blocked' | 'upstream' | null

/** Thrown by a part when the video itself can't be loaded, which fails the whole document. */
export class NoVideoError extends Error {
	public readonly failure: WatchFailure

	public constructor(failure: WatchFailure) {
		super('The video could not be loaded')
		this.name = 'NoVideoError'
		this.failure = failure
	}
}

/** The lookups the parts of one watch document share. Each runs once, when the first part asks. */
export interface WatchSources {
	/** Rejects with `NoVideoError`: without the video's own data there is no document. */
	info: () => Promise<VideoInfo>
	/** Rejects with YouTube's error; only the `video` part treats that as the video's (`required`). */
	document: () => Promise<VideoDocument>
	/** Never rejects. */
	next: () => Promise<WatchNext>
}

/** Runs `load` once, on the first call, however many parts ask. */
function once<Value>(load: () => Promise<Value>): () => Promise<Value> {
	let promise: Promise<Value> | null = null

	return async function shared() {
		promise ??= load()
		const value = await promise

		return value
	}
}

function videoFailure(cause: unknown): WatchFailure {
	if (cause instanceof YoutubeBlockedError) {
		return 'blocked'
	}

	if (
		cause instanceof UnavailableVideoError ||
		(cause instanceof HttpError && cause.status === 404)
	) {
		return null
	}

	return 'upstream'
}

/** `lookup`, with a failure turned into the document's own (`NoVideoError`). */
export async function required<Value>(videoId: string, lookup: Promise<Value>): Promise<Value> {
	try {
		return await lookup
	} catch (error) {
		const failure = videoFailure(error)

		if (failure === 'upstream') {
			invariant.error('[watch]', videoId, error)
		}

		throw new NoVideoError(failure)
	}
}

/**
 * `withDocument`: the request loads the video document anyway. Its own `/next` response feeds the
 * `/next` lookup (`primeWatchNext`), so that one waits for it instead of asking YouTube again.
 */
export function watchSources(
	videoId: string,
	viewer: User | null,
	{ withDocument }: { withDocument: boolean },
): WatchSources {
	const document = once(async () => {
		const loaded = await getVideoDocument(videoId, undefined, {
			hideAiChannels: hidesAiChannels(viewer),
		})

		return loaded
	})

	return {
		info: once(async () => {
			const info = await required(videoId, getVideoInfo(videoId))

			return info
		}),
		document,
		next: once(async () => {
			if (withDocument) {
				const loaded = await document().catch(() => null)

				if (loaded?.nextMissing === true) {
					return NO_WATCH_NEXT
				}
			}

			const next = await getWatchNext(videoId)

			return next
		}),
	}
}
