import type { Playback } from '@sousvide/player/playback'
import { Factory } from 'fishery'

/* A direct DASH VOD with its manifest inline: what `GET /api/watch/<id>` answers for most videos. */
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
