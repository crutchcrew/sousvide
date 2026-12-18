import { afterAll, describe, expect, it, spyOn } from 'bun:test'

import type Shaka from '@crutchcrew/shaka'
import { VideoPlaybackAbrRequest } from 'googlevideo/protos'
import { SabrStreamingAdapter } from 'googlevideo/sabr-streaming-adapter'
import { Window } from 'happy-dom'

import { createFormatKey } from 'googlevideo/utils'

import { playerTrackFactory } from '../../tests/factories/player-track'
import { sabrFormatFactory } from '../../tests/factories/sabr-format'

// Shaka reads browser globals when its bundle loads; requests below use a fake networking engine.
const page = new Window({ url: 'http://localhost' })

const browserGlobals = {
	window: page,
	self: page,
	document: page.document,
	navigator: page.navigator,
	location: page.location,
}

const originalGlobals = Object.keys(browserGlobals).map(
	(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)

for (const [name, value] of Object.entries(browserGlobals)) {
	Object.defineProperty(globalThis, name, { configurable: true, value })
}

const { default: shaka } = await import('@crutchcrew/shaka')

const { ShakaPlayerAdapter } = await import('./shaka-adapter')

const { SabrDiagnostics } = await import('./sabr-diagnostics')

const { PlaybackDiagnostics } = await import('./diagnostics')

const { discardDiagnostics } = await import('./engine-backend-test-harness')

function formatRequest() {
	const player = new shaka.Player()
	const networking = player.getNetworkingEngine()

	if (!networking) {
		throw new Error('Expected networking engine')
	}

	const register = spyOn(networking, 'registerRequestFilter')
	const audio = sabrFormatFactory.build({ itag: 140 })
	const video = sabrFormatFactory.build({ itag: 244, width: 1280, height: 720 })
	const adapter = new ShakaPlayerAdapter()
	const sabr = new SabrStreamingAdapter({ playerAdapter: adapter })
	sabr.setStreamingURL('https://example.googlevideo.com/videoplayback')
	sabr.setServerAbrFormats([audio, video])
	sabr.setUstreamerConfig('AQ==')
	sabr.attach(player)
	const [[filter]] = register.mock.calls
	const tracks = spyOn(player, 'getVariantTracks')

	const request = shaka.net.NetworkingEngine.makeRequest(
		[`sabr://video?key=${createFormatKey(video)}`],
		shaka.net.NetworkingEngine.defaultRetryParameters(),
	)

	return { player, sabr, adapter, audio, video, filter, tracks, request, networking }
}

describe('Shaka formats', () => {
	afterAll(async () => {
		for (const [name, descriptor] of originalGlobals) {
			if (descriptor) {
				Object.defineProperty(globalThis, name, descriptor)
			} else {
				Reflect.deleteProperty(globalThis, name)
			}
		}

		await page.happyDOM.close()
	})

	it('remembers formats while remote playback hides the variant tracks', async () => {
		const { player, sabr, adapter, audio, video, filter, tracks, request } = formatRequest()
		tracks.mockReturnValue([
			playerTrackFactory.build({ originalVideoId: '244', originalAudioId: '140' }),
		])
		expect(adapter.getActiveTrackFormats(video, [audio, video])).toEqual({
			audioFormat: audio,
			videoFormat: video,
		})
		tracks.mockReturnValue([])
		await filter(shaka.net.NetworkingEngine.RequestType.SEGMENT, request)
		const { body } = request

		if (!(body instanceof Uint8Array)) {
			throw new TypeError('Expected encoded SABR body')
		}

		expect(VideoPlaybackAbrRequest.decode(body)).toMatchObject({
			selectedAudioFormatIds: [{ itag: 140 }],
			selectedVideoFormatIds: [{ itag: 244 }],
		})
		sabr.dispose()
		await player.destroy()
	})

	it('empty startup tracks retry without a body or fetch before attempts are exhausted', async () => {
		const { player, sabr, tracks, request, networking } = formatRequest()
		const fetchSpy = spyOn(globalThis, 'fetch')
		tracks.mockReturnValue([])
		request.retryParameters.maxAttempts = 1
		const recoverable: boolean[] = []
		networking.addEventListener('retry', (event) => {
			const error: unknown = 'error' in event ? event.error : undefined

			if (error instanceof shaka.util.Error) {
				recoverable.push(error.severity === shaka.util.Error.Severity.RECOVERABLE)
			}
		})
		let failure: Shaka.util.Error | null = null

		try {
			await networking.request(shaka.net.NetworkingEngine.RequestType.SEGMENT, request).promise
		} catch (error) {
			if (!(error instanceof shaka.util.Error)) {
				throw error
			}

			failure = error
		}

		expect(failure).toMatchObject({ code: shaka.util.Error.Code.HTTP_ERROR })
		expect(recoverable).toEqual([true])
		expect(request.body).toBeNull()
		expect(fetchSpy).not.toHaveBeenCalled()
		fetchSpy.mockRestore()
		sabr.dispose()
		await player.destroy()
	})

	it('Shaka retries unavailable formats and builds a valid body when tracks appear', async () => {
		const { player, sabr, tracks, request, networking } = formatRequest()
		const fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 500 }))
		tracks.mockReturnValue([])
		request.retryParameters = {
			...request.retryParameters,
			maxAttempts: 2,
			baseDelay: 1,
			fuzzFactor: 0,
		}
		networking.addEventListener('retry', () => {
			tracks.mockReturnValue([
				playerTrackFactory.build({ originalVideoId: '244', originalAudioId: '140' }),
			])
		})
		await networking
			.request(shaka.net.NetworkingEngine.RequestType.SEGMENT, request)
			.promise.catch(() => {
				// The second request reaches the server, which returns 500 in this test.
			})
		expect(fetchSpy).toHaveBeenCalledTimes(1)
		const body = fetchSpy.mock.calls[0][1]?.body

		if (!(body instanceof Uint8Array || body instanceof ArrayBuffer)) {
			throw new TypeError('Expected a valid SABR request body')
		}

		expect(VideoPlaybackAbrRequest.decode(new Uint8Array(body))).toMatchObject({
			selectedAudioFormatIds: [{ itag: 140 }],
			selectedVideoFormatIds: [{ itag: 244 }],
		})
		fetchSpy.mockRestore()
		sabr.dispose()
		await player.destroy()
	})

	it('request diagnostics keep the formats used before tracks and remote state change', async () => {
		const video = document.createElement('video')
		Object.defineProperty(video, 'remote', { value: { state: 'connecting' } })

		const diagnostics = new PlaybackDiagnostics(video, 'abcdefghijk', {
			protocol: 'sabr',
			listener: discardDiagnostics,
		})

		const record = spyOn(diagnostics, 'record').mockImplementation(() => {
			// Capture events without uploading them.
		})

		const player = new shaka.Player()
		const media = spyOn(player, 'getMediaElement').mockReturnValue(video)
		const remote = spyOn(player, 'isRemotePlayback').mockReturnValue(true)
		const tracks = spyOn(player, 'getVariantTracks').mockReturnValue([])

		const request = shaka.net.NetworkingEngine.makeRequest(
			['sabr://video?key=244'],
			shaka.net.NetworkingEngine.defaultRetryParameters(),
		)

		request.body = VideoPlaybackAbrRequest.encode({
			initializationFormatIds: [],
			bufferedRanges: [],
			selectedCaptionFormatIds: [],
			ssapPlaybackInfos: [],
			field1000: [],
			partialSegments: [],
			selectedAudioFormatIds: [{ itag: 140 }],
			selectedVideoFormatIds: [{ itag: 244 }],
		}).finish()
		const sabrDiagnostics = new SabrDiagnostics(diagnostics)
		sabrDiagnostics.prepared(request, player)
		tracks.mockReturnValue(playerTrackFactory.buildList(1))
		remote.mockReturnValue(false)
		sabrDiagnostics.report({
			uri: 'https://example.googlevideo.com/videoplayback?rn=1',
			request,
			metadata: {
				isSABR: true,
				timestamp: 0,
				error: { sabrError: { type: 'sabr.media_serving_enforcement_id_error' } },
			},
			outcome: 'error',
		})
		expect(record).toHaveBeenCalledWith(
			'sabr-request',
			expect.objectContaining({
				tracks: 0,
				remote: true,
				remoteState: 'connecting',
				activeAudioItag: 140,
				activeVideoItag: 244,
				sabrErrorType: 'sabr.media_serving_enforcement_id_error',
			}),
		)
		diagnostics.dispose()
		media.mockRestore()
		remote.mockRestore()
		tracks.mockRestore()
		record.mockRestore()
		await player.destroy()
	})
})
