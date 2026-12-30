import { expect, spyOn } from 'bun:test'

import type Shaka from '@crutchcrew/shaka'
import {
	FormatInitializationMetadata,
	MediaHeader,
	NextRequestPolicy,
	StreamProtectionStatus,
	UMPPartId,
	VideoPlaybackAbrRequest,
} from 'googlevideo/protos'
import type { RequestFilter, SabrRequestMetadata } from 'googlevideo/sabr-streaming-adapter'
import { CompositeBuffer, UmpWriter } from 'googlevideo/ump'

import { CacheManager, RequestMetadataManager } from 'googlevideo/utils'

import { installBrowserGlobals } from '../../tests/harness/browser-globals'
import { PlaybackDiagnostics } from './diagnostics'
import { discardDiagnostics } from './engine-backend-test-harness'

// Shaka reads browser globals when its bundle loads; requests below use a fake networking engine.
const { restore } = installBrowserGlobals()

const { default: shaka } = await import('@crutchcrew/shaka')

const { ShakaPlayerAdapter } = await import('./shaka-adapter')

const { isSabrAttestationStall } = await import('./sabr-session')

function registerFilter(interceptor: RequestFilter): Shaka.extern.RequestFilter {
	const networkingEngine = new shaka.net.NetworkingEngine()

	const registerRequestFilter = spyOn(networkingEngine, 'registerRequestFilter').mockImplementation(
		(_filter: Shaka.extern.RequestFilter): void => {
			/* Capture the registered filter without making a network request. */
		},
	)

	class TestAdapter extends ShakaPlayerAdapter {
		public constructor() {
			super()
			this.player = new shaka.Player()
			spyOn(this.player, 'getNetworkingEngine').mockReturnValue(networkingEngine)
		}
	}

	new TestAdapter().registerRequestInterceptor(interceptor)

	return registerRequestFilter.mock.calls[0][0]
}

function ignoredResponse() {
	const buffer = new CompositeBuffer()
	const writer = new UmpWriter(buffer)
	writer.write(20, MediaHeader.encode({ itag: 251, headerId: 1 }).finish())
	writer.write(42, FormatInitializationMetadata.encode({ formatId: { itag: 140 } }).finish())
	writer.write(21, new Uint8Array([1, 9, 8, 7]))
	writer.write(22, new Uint8Array([1]))

	return umpBytes(buffer)
}

function umpBytes(buffer: CompositeBuffer) {
	const bytes = new Uint8Array(buffer.getLength())
	let offset = 0

	for (const chunk of buffer.chunks) {
		bytes.set(chunk, offset)
		offset += chunk.length
	}

	return bytes
}

function protectionResponse(status: number, backoffTimeMs: number): Uint8Array<ArrayBuffer> {
	const buffer = new CompositeBuffer()
	const writer = new UmpWriter(buffer)
	writer.write(UMPPartId.NEXT_REQUEST_POLICY, NextRequestPolicy.encode({ backoffTimeMs }).finish())
	writer.write(
		UMPPartId.STREAM_PROTECTION_STATUS,
		StreamProtectionStatus.encode({ status }).finish(),
	)

	return umpBytes(buffer)
}

function queueResponses(
	fetchSpy: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>>,
	streaming: boolean,
	options?: { bytes: Uint8Array<ArrayBuffer>; count: number },
): void {
	const bytes = options?.bytes ?? ignoredResponse()
	const count = options?.count ?? 4

	for (let index = 0; index < count; index += 1) {
		const response = new Response(bytes, {
			headers: { 'content-type': 'application/vnd.yt-ump' },
		})

		if (!streaming) {
			Object.defineProperty(response, 'body', { value: null })
		}

		fetchSpy.mockResolvedValueOnce(response)
	}
}

async function requestFailure(
	operation: Shaka.extern.IAbortableOperation<Shaka.extern.Response>,
): Promise<Shaka.util.Error> {
	try {
		await operation.promise
		throw new Error('Expected request failure')
	} catch (error) {
		if (error instanceof shaka.util.Error) {
			return error
		}

		throw error
	}
}

export async function cleanupShakaGlobals(): Promise<void> {
	await restore()
}

export {
	shaka,
	ShakaPlayerAdapter,
	registerFilter,
	queueResponses,
	requestFailure,
	protectionResponse,
}

export async function withAdapterRequest(
	requestMetadata: SabrRequestMetadata,
	retryParameters: Partial<Shaka.extern.RetryParameters>,
	run: (context: {
		metadata: RequestMetadataManager
		uri: string
		networking: Shaka.net.NetworkingEngine
		request: Shaka.extern.Request
	}) => Promise<void>,
): Promise<void> {
	const player = new shaka.Player()
	const metadata = new RequestMetadataManager()
	const cache = new CacheManager()
	const adapter = new ShakaPlayerAdapter()
	const uri = 'https://rr1.googlevideo.com/videoplayback?rn=1'
	metadata.setRequestMetadata(uri, requestMetadata)
	adapter.initialize(player, metadata, cache)

	try {
		const networking = player.getNetworkingEngine()

		if (!networking) {
			throw new Error('Networking engine missing')
		}

		const request = shaka.net.NetworkingEngine.makeRequest([uri], {
			...shaka.net.NetworkingEngine.defaultRetryParameters(),
			...retryParameters,
		})

		await run({ metadata, uri, networking, request })
	} finally {
		adapter.dispose()
		cache.dispose()
		await player.destroy()
	}
}

export async function emptyResponseDiagnostics(streaming: boolean): Promise<void> {
	const fetchSpy = spyOn(globalThis, 'fetch')
	queueResponses(fetchSpy, streaming, { bytes: protectionResponse(2, 0), count: 1 })

	const record = spyOn(PlaybackDiagnostics.prototype, 'record').mockImplementation(() => {
		/* Capture the adapter's real diagnostics without uploading. */
	})

	const player = new shaka.Player()
	const metadata = new RequestMetadataManager()
	const cache = new CacheManager()

	const diagnostics = new PlaybackDiagnostics(document.createElement('video'), 'abcdefghijk', {
		protocol: 'sabr',
		listener: discardDiagnostics,
	})

	const adapter = new ShakaPlayerAdapter(diagnostics)
	const uri = 'https://rr1.googlevideo.com/videoplayback?rn=1'
	metadata.setRequestMetadata(uri, { isSABR: true, timestamp: Date.now() })

	adapter.initialize(player, metadata, cache)

	try {
		const networking = player.getNetworkingEngine()

		if (!networking) {
			throw new Error('Networking engine missing')
		}

		const request = shaka.net.NetworkingEngine.makeRequest([uri], {
			...shaka.net.NetworkingEngine.defaultRetryParameters(),
			maxAttempts: 1,
			timeout: 0,
		})

		await requestFailure(
			networking.request(shaka.net.NetworkingEngine.RequestType.SEGMENT, request),
		)
		expect(record).toHaveBeenCalledWith(
			'sabr-request',
			expect.objectContaining({ outcome: 'error', message: 'Empty response' }),
		)
	} finally {
		adapter.dispose()
		cache.dispose()
		diagnostics.dispose()
		await player.destroy()
		fetchSpy.mockRestore()
		record.mockRestore()
	}
}

export async function staleProtectionResponse(streaming: boolean): Promise<void> {
	const fetchSpy = spyOn(globalThis, 'fetch')
	queueResponses(fetchSpy, streaming, { bytes: protectionResponse(2, 0), count: 1 })
	queueResponses(fetchSpy, streaming, { bytes: new Uint8Array(), count: 1 })

	try {
		await withAdapterRequest(
			{ isSABR: true, timestamp: Date.now() },
			{ maxAttempts: 8, baseDelay: 0, timeout: 0 },
			async ({ metadata, uri, networking, request }) => {
				request.body = VideoPlaybackAbrRequest.encode({
					clientAbrState: { playerTimeMs: '60000' },
					initializationFormatIds: [],
					selectedAudioFormatIds: [],
					selectedVideoFormatIds: [],
					selectedCaptionFormatIds: [],
					ssapPlaybackInfos: [],
					bufferedRanges: [],
					field1000: [],
					partialSegments: [],
				}).finish()

				const failure = await requestFailure(
					networking.request(shaka.net.NetworkingEngine.RequestType.SEGMENT, request),
				)

				expect(failure.severity).toBe(shaka.util.Error.Severity.CRITICAL)
				expect(isSabrAttestationStall(failure)).toBe(false)
				expect(fetchSpy).toHaveBeenCalledTimes(2)
				expect(metadata.getRequestMetadata(uri)).toMatchObject({
					streamInfo: undefined,
					error: undefined,
				})
			},
		)
	} finally {
		fetchSpy.mockRestore()
	}
}
