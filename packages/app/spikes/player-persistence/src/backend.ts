import type { PlayerBackend } from '@sousvide/player/backend'

interface Timing {
	seconds: number
	video: { start: number; duration: number }[]
	audio: { start: number; duration: number }[]
}

const TIMESCALE = 48_000

function representation(kind: 'audio' | 'video', timing: Timing): string {
	const segments = timing[kind]
		.map(({ duration }) => `<S d="${Math.round(duration * TIMESCALE)}"/>`)
		.join('')

	const codec =
		kind === 'video'
			? 'codecs="avc1.4d001e" width="640" height="360" frameRate="30" bandwidth="400000"'
			: 'codecs="mp4a.40.2" audioSamplingRate="48000" bandwidth="64000"'

	return `<AdaptationSet contentType="${kind}" mimeType="${kind}/mp4" segmentAlignment="true"><SegmentTemplate timescale="${TIMESCALE}" initialization="${kind}-init.mp4" media="${kind}-$Number$.m4s" startNumber="1"><SegmentTimeline>${segments}</SegmentTimeline></SegmentTemplate><Representation id="${kind}" ${codec}/></AdaptationSet>`
}

/** Direct DASH, as the server answers for an ordinary VOD: an inline MPD, media over plain requests. */
export const fixtureBackend: PlayerBackend = {
	playback: async (videoId) => {
		const response = await fetch('/media/timing.json')
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion -- our own generator wrote it
		const timing = (await response.json()) as Timing

		return {
			videoId,
			mode: 'direct',
			protocol: 'dash',
			sources: ['dash'],
			manifest: {
				kind: 'mpd',
				mpd: `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" profiles="urn:mpeg:dash:profile:isoff-live:2011" minBufferTime="PT2S" mediaPresentationDuration="PT${timing.seconds}S"><BaseURL>${location.origin}/media/</BaseURL><Period>${representation('video', timing)}${representation('audio', timing)}</Period></MPD>`,
			},
			durationSecs: timing.seconds,
			live: null,
			drm: null,
			// Desktop Safari then plays from `<source>` children, as in the app. Nothing fetches it without a receiver.
			airplay: { url: '/media/airplay.m3u8' },
			sabr: null,
			poToken: null,
			poTokenMinted: false,
			progressive: null,
		}
	},
	access: () => null,
	renewAccess: async () => ({ retry: false }),
	headers: () => ({}),
	reloadSabr: async () => Response.error(),
	canMintPoToken: async () => false,
	requestUrl: (url) => url,
	liveSegmentUrl: () => '',
	requestKind: (url) => (url.pathname.startsWith('/media/') ? 'media' : null),
	reachable: async () => true,
}
