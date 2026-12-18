import { mock, type Mock } from 'bun:test'

import type { PlayerAccess, PlayerBackend, RequestKind } from '@sousvide/player/backend'
import type { Playback } from '@sousvide/player/playback'

import type { DiagnosticsListener } from './diagnostics'

/** The header the fake backend's access adds to a request. */
export const ACCESS_HEADER = 'x-access'

/**
 * A backend for the engine specs, answering from mocks. Its routes mirror the app's (`/player/proxy`,
 * `/player/<id>/live/`), so a spec can fail a request at a familiar URL.
 */
export interface FakeBackend extends PlayerBackend {
	playback: Mock<PlayerBackend['playback']>
	renewAccess: Mock<PlayerBackend['renewAccess']>
	reloadSabr: Mock<PlayerBackend['reloadSabr']>
	canMintPoToken: Mock<PlayerBackend['canMintPoToken']>
	reachable: Mock<PlayerBackend['reachable']>
	/** Replaces the access, as a held renewal does. */
	hold: (access: PlayerAccess | null) => void
}

/** Takes a load's diagnostic events and drops them: specs watch `PlaybackDiagnostics` itself. */
export function discardDiagnostics(): ReturnType<DiagnosticsListener> {
	return {
		record: () => {
			// Dropped.
		},
		flush: () => {
			// Nothing is sent.
		},
		dispose: () => {
			// Nothing is held.
		},
	}
}

/** Access to `videoId` until `expiresAt` (Unix seconds). */
export function accessFor(videoId: string, expiresAt: number): PlayerAccess {
	return { videoId, expiresAt: expiresAt * 1000 }
}

export function fakeBackend(initial: PlayerAccess | null = null): FakeBackend {
	let access = initial

	return {
		playback: mock<PlayerBackend['playback']>(async () => {
			throw new Error('No playback answer')
		}),
		access: () => access,
		renewAccess: mock<PlayerBackend['renewAccess']>(async () => ({ retry: true })),
		headers: (): Record<string, string> =>
			access === null ? {} : { [ACCESS_HEADER]: `${access.expiresAt}` },
		reloadSabr: mock<PlayerBackend['reloadSabr']>(async () =>
			Response.json({ streamingUrl: 'https://example.googlevideo.com/new', ustreamerConfig: '' }),
		),
		canMintPoToken: mock<PlayerBackend['canMintPoToken']>(async () => false),
		requestUrl: (url) => {
			if (url.origin === location.origin) {
				return url
			}

			const proxied = new URL(`/player/proxy${url.pathname}${url.search}`, location.origin)
			proxied.searchParams.set('__host', url.host)

			return proxied
		},
		liveSegmentUrl: (videoId, itag) =>
			new URL(`/player/${videoId}/live/${itag}/`, location.origin).href,
		requestKind: (url): RequestKind | null => {
			if (url.origin !== location.origin || !url.pathname.startsWith('/player/')) {
				return null
			}

			if (/^\/player\/(?:proxy\/videoplayback|[^/]+\/live)(?:\/|$)/u.test(url.pathname)) {
				return 'media'
			}

			return url.pathname.startsWith('/player/proxy/api/manifest/') ? 'manifest' : 'server'
		},
		reachable: mock<PlayerBackend['reachable']>(async () => true),
		hold: (next) => {
			access = next
		},
	}
}

/** The playback lookups a spec's fake backend answered: the video and protocol of each, in order. */
export function lookups(lookup: FakeBackend['playback']): [string, string | undefined][] {
	return lookup.mock.calls.map(([videoId, protocol]) => [videoId, protocol])
}

/** A lookup of the spec's video over DASH, as a recovery or a switch asks for it. */
export const DASH_LOOKUP: [string, string | undefined] = ['abcdefghijk', 'dash']

/** Holds the lookup's next answer until the spec gives it. */
export function delayPlaybackResponse(
	lookup: FakeBackend['playback'],
): (playback: Playback) => void {
	const answer = Promise.withResolvers<Playback>()
	lookup.mockReturnValueOnce(answer.promise)

	return answer.resolve
}
