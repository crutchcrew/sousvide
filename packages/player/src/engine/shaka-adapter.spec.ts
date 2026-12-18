import { afterAll, describe, expect, it, mock, spyOn } from 'bun:test'

import { VideoPlaybackAbrRequest } from 'googlevideo/protos'
import type { RequestFilter } from 'googlevideo/sabr-streaming-adapter'

import { CacheManager, RequestMetadataManager } from 'googlevideo/utils'

import { sabrFormatFactory } from '../../tests/factories/sabr-format'
import { SabrDiagnostics } from './sabr-diagnostics'
import { SabrItagScanner } from './sabr-itag-scanner'
import {
	cleanupShakaGlobals,
	emptyResponseDiagnostics,
	protectionResponse,
	queueResponses,
	registerFilter,
	requestFailure,
	shaka,
	ShakaPlayerAdapter,
	staleProtectionResponse,
} from './shaka-adapter-test-harness'

const { isSabrAttestationStall } = await import('./sabr-session')

describe('Shaka adapter', () => {
	afterAll(cleanupShakaGlobals)

	it.each([
		'sabr://video?key=137',
		'https://rr1.googlevideo.com/videoplayback?source=youtube&itag=137',
	])('rebuilds retries from the original URI, method and body: %s', async (originalUri) => {
		const originalBody = new Uint8Array([1, 2, 3])
		const rewrittenBody = new Uint8Array([4, 5, 6])
		const received: { url: string; method: string; body: unknown }[] = []

		const filter = registerFilter((request) => {
			received.push({ url: request.url, method: request.method, body: request.body })

			return {
				...request,
				url: `${request.url}&rn=1`,
				method: 'POST',
				body: rewrittenBody,
			}
		})

		const request = shaka.net.NetworkingEngine.makeRequest(
			[originalUri],
			shaka.net.NetworkingEngine.defaultRetryParameters(),
		)

		request.body = originalBody

		await filter(shaka.net.NetworkingEngine.RequestType.SEGMENT, request)
		expect(request).toMatchObject({
			uris: [`${originalUri}&rn=1`],
			method: 'POST',
			body: rewrittenBody,
		})
		await filter(shaka.net.NetworkingEngine.RequestType.SEGMENT, request)
		expect(received).toEqual([
			{ url: originalUri, method: 'GET', body: originalBody },
			{ url: originalUri, method: 'GET', body: originalBody },
		])
	})

	it.each([
		['https://rr1.googlevideo.com/videoplayback?sabr=1', 'SEGMENT', true],
		['https://example.com/segment', 'SEGMENT', false],
		['sabr://video?key=137', 'MANIFEST', false],
	] as const)('gates %s requests of type %s', async (uri, type, intercepted) => {
		const interceptor = mock<RequestFilter>((request) => request)
		const filter = registerFilter(interceptor)

		const request = shaka.net.NetworkingEngine.makeRequest(
			[uri],
			shaka.net.NetworkingEngine.defaultRetryParameters(),
		)

		await filter(shaka.net.NetworkingEngine.RequestType[type], request)
		expect(interceptor).toHaveBeenCalledTimes(intercepted ? 1 : 0)
	})

	it.each([true, false])(
		'stops retries after two empty results per request (streaming: %s)',
		async (streaming) => {
			const fetchSpy = spyOn(globalThis, 'fetch')

			queueResponses(fetchSpy, streaming)

			spyOn(SabrDiagnostics.prototype, 'itagScanner').mockImplementation(
				() => new SabrItagScanner(),
			)
			const ignored = spyOn(SabrDiagnostics.prototype, 'seenItags')
			const player = new shaka.Player()
			const networking = player.getNetworkingEngine()
			const metadata = new RequestMetadataManager()
			const cache = new CacheManager()
			const adapter = new ShakaPlayerAdapter()
			const uri = 'https://rr1.googlevideo.com/videoplayback?rn=1'
			metadata.setRequestMetadata(uri, {
				isSABR: true,
				format: sabrFormatFactory.build({ itag: 248 }),
				timestamp: Date.now(),
			})
			adapter.initialize(player, metadata, cache)

			try {
				if (!networking) {
					throw new Error('Networking engine missing')
				}

				const request = shaka.net.NetworkingEngine.makeRequest([uri], {
					...shaka.net.NetworkingEngine.defaultRetryParameters(),
					maxAttempts: 8,
					baseDelay: 0,
					timeout: 0,
				})

				const failure = await requestFailure(
					networking.request(shaka.net.NetworkingEngine.RequestType.SEGMENT, request),
				)

				expect(failure).toMatchObject({ severity: shaka.util.Error.Severity.CRITICAL })
				expect(isSabrAttestationStall(failure)).toBe(false)
				expect(fetchSpy).toHaveBeenCalledTimes(2)
				expect(ignored.mock.calls.map((call) => call[1])).toEqual([
					[251, 140],
					[251, 140],
				])

				const freshRequest = shaka.net.NetworkingEngine.makeRequest([uri], request.retryParameters)

				const freshFailure = await requestFailure(
					networking.request(shaka.net.NetworkingEngine.RequestType.SEGMENT, freshRequest),
				)

				expect(freshFailure).toMatchObject({ severity: shaka.util.Error.Severity.CRITICAL })
				expect(fetchSpy).toHaveBeenCalledTimes(4)
			} finally {
				adapter.dispose()
				cache.dispose()
				await player.destroy()
				fetchSpy.mockRestore()
				ignored.mockRestore()
			}
		},
	)

	it.each(
		[
			{ streaming: true, status: 2 },
			{ streaming: false, status: 2 },
			{ streaming: true, status: 3 },
			{ streaming: false, status: 3 },
			{ streaming: true, status: 1 },
		].flatMap((entry) =>
			[undefined, 0, 49_999, 50_000, 60_000].map((playerTimeMs) => ({
				streaming: entry.streaming,
				status: entry.status,
				playerTimeMs,
			})),
		),
	)(
		'marks only repeated empty attestation replies at the frontier: %j',
		async ({ streaming, status, playerTimeMs }) => {
			const fetchSpy = spyOn(globalThis, 'fetch')
			queueResponses(fetchSpy, streaming, { bytes: protectionResponse(status, 0), count: 4 })
			const player = new shaka.Player()
			const metadata = new RequestMetadataManager()
			const cache = new CacheManager()
			const adapter = new ShakaPlayerAdapter()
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

				if (playerTimeMs !== undefined) {
					request.body = VideoPlaybackAbrRequest.encode({
						clientAbrState: { playerTimeMs: `${playerTimeMs}` },
						initializationFormatIds: [],
						selectedAudioFormatIds: [],
						selectedVideoFormatIds: [],
						selectedCaptionFormatIds: [],
						ssapPlaybackInfos: [],
						bufferedRanges: [],
						field1000: [],
						partialSegments: [],
					}).finish()
				}

				const first = await requestFailure(
					networking.request(shaka.net.NetworkingEngine.RequestType.SEGMENT, request),
				)

				expect(isSabrAttestationStall(first)).toBe(false)

				const second = await requestFailure(
					networking.request(shaka.net.NetworkingEngine.RequestType.SEGMENT, request),
				)

				expect(second.severity).toBe(shaka.util.Error.Severity.CRITICAL)
				expect(isSabrAttestationStall(second)).toBe(
					(status === 2 || status === 3) && (playerTimeMs ?? 0) >= 50_000,
				)
				expect(fetchSpy).toHaveBeenCalledTimes(2)
			} finally {
				adapter.dispose()
				cache.dispose()
				await player.destroy()
				fetchSpy.mockRestore()
			}
		},
	)

	it.each([true, false])(
		'does not inherit attestation status from an earlier response (streaming: %s)',
		staleProtectionResponse,
	)

	it.each([true, false])(
		'records the real Shaka empty-response cause (streaming: %s)',
		emptyResponseDiagnostics,
	)

	it.each([true, false])(
		'keeps positive server backoff separate from attestation stalls (streaming: %s)',
		async (streaming) => {
			const fetchSpy = spyOn(globalThis, 'fetch')
			queueResponses(fetchSpy, streaming, { bytes: protectionResponse(2, 1), count: 6 })
			const report = spyOn(SabrDiagnostics.prototype, 'report')
			const player = new shaka.Player()
			const metadata = new RequestMetadataManager()
			const cache = new CacheManager()
			const adapter = new ShakaPlayerAdapter()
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

				const failure = await requestFailure(
					networking.request(shaka.net.NetworkingEngine.RequestType.SEGMENT, request),
				)

				expect(isSabrAttestationStall(failure)).toBe(false)
				expect(report.mock.calls.map(([event]) => event.outcome)).toEqual([
					'backoff',
					'backoff',
					'backoff',
					'backoff',
					'backoff',
					'backoff',
				])
				expect(fetchSpy).toHaveBeenCalledTimes(6)
			} finally {
				adapter.dispose()
				cache.dispose()
				await player.destroy()
				fetchSpy.mockRestore()
				report.mockRestore()
			}
		},
	)
})
