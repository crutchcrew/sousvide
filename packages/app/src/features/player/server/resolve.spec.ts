import { afterEach, describe, expect, it, spyOn } from 'bun:test'

import type { ResolvedPlayback } from '@sousvide/player/playback'
import type { Innertube } from 'youtubei.js'

import * as activity from '#/server/playback-activity'
import * as retry from '#/server/youtube-proxy-retry'

import * as innertube from './innertube'
import * as poToken from './po-token'
import { resolvePlayback } from './resolve'

/** Resolves a live stream, or one in this state, for which YouTube gives each client only these manifests, and the others nothing. */
async function resolveLive(
	manifests: Record<'VISIONOS' | 'WEB', { dashManifestUrl?: string; hlsManifestUrl?: string }>,
	state: 'isLive' | 'isPostLiveDvr' = 'isLive',
): Promise<ResolvedPlayback> {
	// SAFETY: with the requests below faked, only the session's optional player is read from it.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a whole Innertube needs the network
	spyOn(innertube, 'playbackInnertube').mockResolvedValue({ session: {} } as Innertube)
	spyOn(poToken, 'mintPoToken').mockResolvedValue('token')
	spyOn(innertube, 'fetchPlayer').mockImplementation(async (_, __, extra) => {
		const client = extra?.client ?? 'WEB'

		if (client !== 'WEB' && client !== 'VISIONOS') {
			throw new Error('no answer')
		}

		const data = {
			playabilityStatus: { status: 'OK' },
			videoDetails: { [state]: true },
			streamingData: {
				expiresInSeconds: '21540',
				formats: [],
				adaptiveFormats: [],
				...manifests[client],
			},
		}

		return { success: true, status_code: 200, data }
	})

	return resolvePlayback('dQw4w9WgXcQ')
}

describe('resolving playback', () => {
	afterEach(() => {
		spyOn(retry, 'retryOnNewAddress').mockRestore()
		spyOn(activity, 'notePlayback').mockRestore()
		spyOn(innertube, 'playbackInnertube').mockRestore()
		spyOn(innertube, 'fetchPlayer').mockRestore()
		spyOn(poToken, 'mintPoToken').mockRestore()
	})

	it('counts as playback before the first media request', async () => {
		const noted = spyOn(activity, 'notePlayback')
		spyOn(retry, 'retryOnNewAddress').mockImplementation(async () => {
			// Noted before any YouTube request, so a search cannot rotate the address meanwhile.
			expect(noted).toHaveBeenCalledTimes(1)

			throw new Error('stop here')
		})

		expect(await resolvePlayback('dQw4w9WgXcQ').catch(String)).toBe('Error: stop here')
	})

	it.each([
		['live', 'isLive'],
		['post-live', 'isPostLiveDvr'],
	] as const)(
		"plays an HLS-only %s stream from the direct client, whose segments WEB's HLS is refused",
		async (mode, state) => {
			const playback = await resolveLive(
				{
					VISIONOS: { hlsManifestUrl: 'https://manifest.example/visionos.m3u8' },
					WEB: { hlsManifestUrl: 'https://manifest.example/web.m3u8' },
				},
				state,
			)

			expect(playback).toMatchObject({
				mode,
				protocol: 'hls',
				manifest: { url: 'https://manifest.example/visionos.m3u8' },
			})
		},
	)

	it("prefers WEB's DASH to the direct client's HLS", async () => {
		const playback = await resolveLive({
			VISIONOS: { hlsManifestUrl: 'https://manifest.example/visionos.m3u8' },
			WEB: { dashManifestUrl: 'https://manifest.example/web' },
		})

		expect(playback).toMatchObject({
			protocol: 'dash',
			manifest: { url: 'https://manifest.example/web/mpd_version/7' },
		})
	})
})
