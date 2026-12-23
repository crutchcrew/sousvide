/* Mounts the player on the stream that `?stream=` names, with a backend that answers from the page. */

import type { PlayerBackend } from '@sousvide/player/backend'
import type { Playback } from '@sousvide/player/playback'
import { mount } from 'svelte'

import PlayerPage from './player-page.svelte'

const stream = new URLSearchParams(location.search).get('stream') ?? 'live'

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
	airplay: { url: master },
	sabr: null,
	poToken: null,
	poTokenMinted: false,
	progressive: null,
}

const backend: PlayerBackend = {
	playback: async () => {
		// Counted by the specs: a player that can't play the stream must not keep asking.
		await fetch('/lookup', { method: 'POST' })

		return playback
	},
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
