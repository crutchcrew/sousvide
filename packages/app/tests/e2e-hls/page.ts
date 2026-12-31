/*
 * Mounts the player on the stream that `?stream=` names, with a backend that answers from the page.
 * With `&refresh` the stream's URL is about to expire: the player soon asks for another, and gets it
 * once the document has an `answer` event. With `&airplay` an AirPlay receiver can play it too.
 */

import type { PlayerBackend } from '@sousvide/player/backend'
import type { Playback } from '@sousvide/player/playback'
import { mount } from 'svelte'

import PlayerPage from './player-page.svelte'

const params = new URLSearchParams(location.search)

const stream = params.get('stream') ?? 'live'

const live = stream !== 'recorded'

const master = new URL(`/${stream}/master.m3u8`, location.origin).href

const playback: Playback = {
	videoId: 'abcdefghijk',
	mode: live ? 'live' : 'direct',
	protocol: 'hls',
	sources: ['hls'],
	manifest: { kind: 'url', url: master, format: 'hls' },
	durationSecs: null,
	live: null,
	drm: null,
	airplay: params.has('airplay') ? { url: master } : null,
	sabr: null,
	poToken: null,
	poTokenMinted: false,
	progressive: null,
}

/** The player refreshes a live URL five minutes before it expires. */
const REFRESH_AFTER_SECS = 5 * 60 + 5

let lookups = 0

/** The playback whose URL expires, then, once the spec lets it through, the one that replaces it. */
async function refreshedPlayback(): Promise<Playback> {
	lookups += 1

	if (lookups === 1) {
		return {
			...playback,
			manifest: {
				kind: 'url',
				// Counted from each read: the player schedules the refresh once the load worked, however long it took.
				get url() {
					const expires = Math.floor(Date.now() / 1000) + REFRESH_AFTER_SECS

					return `${master}?expire=${expires}`
				},
				format: 'hls',
			},
		}
	}

	await new Promise((resolve) => {
		document.addEventListener('answer', resolve, { once: true })
		document.documentElement.dataset.lookup = 'waiting'
	})

	return playback
}

const backend: PlayerBackend = {
	playback: async () => (params.has('refresh') ? refreshedPlayback() : playback),
	access: () => null,
	renewAccess: async () => ({ retry: false }),
	headers: () => ({}),
	reloadSabr: async () => new Response(null, { status: 404 }),
	canMintPoToken: async () => false,
	requestUrl: (url) => url,
	liveSegmentUrl: () => '',
	requestKind: () => 'media',
	reachable: async () => true,
}

mount(PlayerPage, { target: document.body, props: { backend, live } })
