import type { Playback } from '@sousvide/player/playback'
import { Factory } from 'fishery'

/* A direct DASH VOD with its manifest inline, as returned for an explicit DASH choice. */
export const playbackFactory = Factory.define<Playback>(() => ({
	videoId: 'abcdefghijk',
	mode: 'direct',
	protocol: 'dash',
	sources: ['dash'],
	manifest: { kind: 'mpd', mpd: '<MPD></MPD>' },
	durationSecs: 600,
	live: null,
	drm: null,
	airplay: null,
	sabr: null,
	poToken: null,
	poTokenMinted: false,
	progressive: null,
}))
