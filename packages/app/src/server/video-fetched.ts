import { invariant } from '@crutchcrew/invariant'

/** What a fetch from YouTube tells the listeners about a video. */
export interface FetchedVideo {
	id: string
	/** A broadcast in progress. */
	isLive: boolean
}

type Listener = (video: FetchedVideo) => void

const listeners = new Set<Listener>()

/*
 * Features that follow up on a fresh watch-data fetch (importing comments, say) register here at
 * load time, because `server/` cannot import features. A listener must not throw or block.
 */
export function onVideoFetched(listener: Listener): void {
	listeners.add(listener)
}

/** Tells the listeners that `getVideoInfo` just fetched this video from YouTube. */
export function notifyVideoFetched(video: FetchedVideo): void {
	for (const listener of listeners) {
		try {
			listener(video)
		} catch (error) {
			invariant.error('[video] fetch listener failed:', error)
		}
	}
}
