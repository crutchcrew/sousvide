// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import shaka from '@crutchcrew/shaka'
import { VideoPlaybackAbrRequest } from 'googlevideo/protos'
import {
	SabrUmpProcessor,
	type RequestFilter,
	type ResponseFilter,
	type SabrPlayerAdapter,
	type SabrRequestMetadata,
	type UmpProcessingResult,
} from 'googlevideo/sabr-streaming-adapter'
import type { SabrFormat } from 'googlevideo/shared-types'

import { playerInvariant } from '#/features/player/errors'

import {
	createSegmentCacheKeyFromMetadata,
	type CacheManager,
	type RequestMetadataManager,
} from 'googlevideo/utils'

import type { PlaybackDiagnostics } from './diagnostics'
import { SabrDiagnostics } from './sabr-diagnostics'
import {
	ActiveFormatsUnavailableError,
	asMap,
	createRecoverableError,
	headersToGenericObject,
	isGoogleVideoUrl,
	makeResponse,
	requestErrorMessage,
} from './shaka-utils'

/** How many times a request is resent after the server answered it with only a backoff. */
const MAX_BACKOFF_RETRIES = 5

function requestedPlayerTimeMs(request: shaka.extern.Request): number {
	const { body } = request

	if (!(body instanceof ArrayBuffer || ArrayBuffer.isView(body))) {
		return 0
	}

	try {
		const abr = VideoPlaybackAbrRequest.decode(
			body instanceof ArrayBuffer
				? new Uint8Array(body)
				: new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
		)

		// The SABR request encodes the requested segment start, rather than the viewer's playhead.
		return Number(abr.clientAbrState?.playerTimeMs ?? abr.mediaStartTimeMs ?? 0)
	} catch {
		return 0
	}
}

function hasUnresolvedAttestation(metadata: SabrRequestMetadata): boolean {
	return (
		metadata.isSABR === true &&
		!metadata.error &&
		(metadata.streamInfo?.nextRequestPolicy?.backoffTimeMs ?? 0) === 0 &&
		[2, 3].includes(metadata.streamInfo?.streamProtectionStatus?.status ?? 0)
	)
}

/**
 * `googlevideo` sometimes answers a SABR request with no media, only a `nextRequestPolicy` asking the
 * client to wait (typically right after a redirect, which the SABR adapter follows without honouring
 * the backoff it came with). The request has to be sent again once the delay is over.
 */
class ServerBackoffError extends Error {
	public name = 'ServerBackoffError'

	public readonly delayMs: number
	public readonly playbackCookie: Uint8Array | undefined

	public constructor(delayMs: number, playbackCookie: Uint8Array | undefined) {
		super(`googlevideo asked to back off for ${delayMs}ms`)
		this.delayMs = delayMs
		this.playbackCookie = playbackCookie
	}
}

// oxlint-disable-next-line typescript/promise-function-async
function wait(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			// oxlint-disable-next-line typescript/no-unsafe-assignment
			const { reason } = signal

			reject(reason instanceof Error ? reason : new Error(String(reason)))

			return
		}

		const timer = setTimeout(() => {
			signal.removeEventListener('abort', onAbort)
			resolve()
		}, ms)

		// oxlint-disable-next-line eslint/func-style
		const onAbort = () => {
			clearTimeout(timer)
			// oxlint-disable-next-line typescript/no-unsafe-assignment
			const { reason } = signal
			reject(reason instanceof Error ? reason : new Error(String(reason)))
		}

		signal.addEventListener('abort', onAbort, { once: true })
	})
}

/** Puts the playback cookie from the server's last policy into an encoded VideoPlaybackAbrRequest. */
function withPlaybackCookie(body: BodyInit | null | undefined, cookie: Uint8Array | undefined) {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!cookie || !body || !(body instanceof ArrayBuffer || ArrayBuffer.isView(body))) {
		return body
	}

	const bytes =
		body instanceof ArrayBuffer
			? new Uint8Array(body)
			: new Uint8Array(body.buffer, body.byteOffset, body.byteLength)

	const abrRequest = VideoPlaybackAbrRequest.decode(bytes)

	if (!abrRequest.streamerContext) {
		return body
	}

	abrRequest.streamerContext.playbackCookie = cookie

	// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
	return VideoPlaybackAbrRequest.encode(abrRequest).finish() as BodyInit
}

/**
 * Reads the key/value pairs of a format's `xtags` (base64url protobuf: repeated { key = 1; value = 2 }).
 */
function parseXTags(xtags: string | undefined): Map<string, string> {
	const tags = new Map<string, string>()

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!xtags) {
		return tags
	}

	let bytes: Uint8Array

	try {
		const base64 = decodeURIComponent(xtags).replaceAll('-', '+').replaceAll('_', '/')
		bytes = Uint8Array.from(atob(base64), (char) => char.codePointAt(0) ?? 0)
	} catch {
		return tags
	}

	const decoder = new TextDecoder()

	// oxlint-disable-next-line eslint/func-style, unicorn/consistent-function-scoping
	const readVarint = (buffer: Uint8Array, offset: number): [number, number] => {
		let value = 0
		let shift = 0
		let pos = offset

		while (pos < buffer.length) {
			// oxlint-disable-next-line eslint/no-plusplus
			const byte = buffer[pos++]
			// oxlint-disable-next-line eslint/no-bitwise
			value |= (byte & 0x7f) << shift

			// oxlint-disable-next-line eslint/no-bitwise
			if (!(byte & 0x80)) {
				break
			}

			shift += 7
		}

		return [value, pos]
	}

	// oxlint-disable-next-line eslint/func-style
	const readFields = (buffer: Uint8Array) => {
		const fields = new Map<number, Uint8Array[]>()
		let offset = 0

		while (offset < buffer.length) {
			let tag: number

			let length: number

			;[tag, offset] = readVarint(buffer, offset)

			// oxlint-disable-next-line eslint/no-bitwise
			if ((tag & 7) !== 2) {
				// oxlint-disable-next-line eslint/no-inline-comments
				break // Only length-delimited fields occur here.
			}

			;[length, offset] = readVarint(buffer, offset)
			// oxlint-disable-next-line eslint/no-bitwise
			const field = tag >> 3
			fields.set(field, [...(fields.get(field) ?? []), buffer.subarray(offset, offset + length)])
			offset += length
		}

		return fields
	}

	for (const entry of readFields(bytes).get(1) ?? []) {
		const fields = readFields(entry)
		const key = fields.get(1)?.[0]

		if (key) {
			tags.set(decoder.decode(key), decoder.decode(fields.get(2)?.[0] ?? new Uint8Array()))
		}
	}

	return tags
}

/**
 * The id youtubei.js gives a format's DASH representation, which Shaka reports back as
 * `originalVideoId`/`originalAudioId`. googlevideo's `getUniqueFormatId` leaves out the voice boost
 * (`vb`) variant, so it can't tell e.g. `140` from `140-vb` and the adapter then asks the server for
 * one audio format while declaring the other, which the server answers with nothing but a backoff.
 */
function representationId(format: SabrFormat): string {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (format.width) {
		return format.itag.toString()
	}

	const xtags = parseXTags(format.xtags)
	const parts = [format.itag.toString()]

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (format.audioTrackId) {
		parts.push(format.audioTrackId)
	}

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (format.isDrc || xtags.get('drc') === '1') {
		parts.push('drc')
	}

	if (xtags.get('vb') === '1') {
		parts.push('vb')
	}

	return parts.join('-')
}

interface ShakaResponseArgs {
	uri: string
	request: shaka.extern.Request
	requestType: shaka.net.NetworkingEngine.RequestType
	response: Response
	arrayBuffer?: Uint8Array | ArrayBuffer
}

/*
 * Report progress per chunk: with the stall timeout on, a body that only reports once it is
 * complete would be cut after the connection timeout.
 */
async function readBody(
	response: Response,
	progressUpdated: shaka.extern.ProgressUpdated,
	minBytes: number,
): Promise<ArrayBuffer> {
	if (!response.body) {
		const started = Date.now()
		const whole = await response.arrayBuffer()
		progressUpdated(Date.now() - started, whole.byteLength, 0)

		return whole
	}

	const reader = response.body.getReader()
	const chunks: Uint8Array[] = []
	let loaded = 0
	let reported = 0
	let lastTime = Date.now()

	for (;;) {
		// oxlint-disable-next-line eslint/no-await-in-loop
		const { value, done } = await reader.read()

		if (done) {
			break
		}

		chunks.push(value)
		loaded += value.byteLength
		const now = Date.now()

		if (now - lastTime > 100 && loaded - reported >= minBytes) {
			progressUpdated(now - lastTime, loaded - reported, 0)
			reported = loaded
			lastTime = now
		}
	}

	const body = new Uint8Array(loaded)
	let offset = 0

	for (const chunk of chunks) {
		body.set(chunk, offset)
		offset += chunk.byteLength
	}

	progressUpdated(Date.now() - lastTime, loaded - reported, 0)

	return body.buffer
}

function createShakaResponse(args: ShakaResponseArgs): shaka.extern.Response {
	return makeResponse(
		headersToGenericObject(args.response.headers),
		// oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-argument, typescript/no-unsafe-type-assertion, typescript/prefer-nullish-coalescing, typescript/strict-boolean-expressions, anti-slop/require-safety-comment-for-type-assertion
		(args.arrayBuffer as any) || new ArrayBuffer(0),
		args.response.status,
		args.uri,
		args.response.url,
		args.request,
		args.requestType,
	)
}

function isCriticalHttpError(error: shaka.util.Error): boolean {
	return (
		error.code === shaka.util.Error.Code.HTTP_ERROR &&
		error.severity === shaka.util.Error.Severity.CRITICAL
	)
}

export class ShakaPlayerAdapter implements SabrPlayerAdapter {
	readonly #diagnostics: SabrDiagnostics
	#lastActiveFormats: ReturnType<SabrPlayerAdapter['getActiveTrackFormats']> | undefined
	readonly #formatErrors = new WeakMap<shaka.extern.Request, ActiveFormatsUnavailableError>()
	readonly #emptyResults = new WeakMap<shaka.extern.Request, number>()

	public constructor(diagnostics?: PlaybackDiagnostics) {
		this.#diagnostics = new SabrDiagnostics(diagnostics)
	}

	protected player: shaka.Player | null = null
	private requestMetadataManager?: RequestMetadataManager
	private cacheManager?: CacheManager
	private abortController?: AbortController

	private requestFilter?: (
		type: shaka.net.NetworkingEngine.RequestType,
		request: shaka.extern.Request,
		context?: shaka.extern.RequestContext,
	) => Promise<void>
	private responseFilter?: (
		type: shaka.net.NetworkingEngine.RequestType,
		response: shaka.extern.Response,
		context?: shaka.extern.RequestContext,
	) => Promise<void>

	public initialize(
		player: shaka.Player,
		requestMetadataManager: RequestMetadataManager,
		cacheManager: CacheManager,
	): void {
		this.player = player
		this.requestMetadataManager = requestMetadataManager
		this.cacheManager = cacheManager

		const networkingEngine = shaka.net.NetworkingEngine
		// `sabr` too: this Shaka build looks the scheme plugin up before the async request filters
		// rewrite `sabr://` to the streaming URL, so the plugin must exist for the original scheme.
		const schemes = ['http', 'https', 'sabr']

		playerInvariant(
			shaka.net.HttpFetchPlugin.isSupported(),
			'The Fetch API is not supported in this browser.',
		)

		schemes.forEach((scheme) => {
			networkingEngine.registerScheme(
				scheme,
				this.parseRequest.bind(this),
				networkingEngine.PluginPriority.PREFERRED,
				// Without progress support Shaka ignores the connection and stall timeouts.
				true,
			)
		})
	}

	// oxlint-disable-next-line eslint/max-params
	private parseRequest(
		uri: string,
		request: shaka.extern.Request,
		requestType: shaka.net.NetworkingEngine.RequestType,
		progressUpdated: shaka.extern.ProgressUpdated,
		headersReceived: shaka.extern.HeadersReceived,
		config: shaka.extern.SchemePluginConfig,
	): shaka.extern.IAbortableOperation<shaka.extern.Response> {
		const formatError = this.#formatErrors.get(request)

		if (formatError) {
			return shaka.util.AbortableOperation.failed(formatError)
		}

		const headers = new Headers()
		asMap<string, string>(request.headers).forEach((value, key) => {
			headers.append(key, value)
		})

		const controller = new AbortController()
		this.abortController = controller

		const init: RequestInit = {
			// oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-assignment, typescript/no-unsafe-type-assertion, typescript/prefer-nullish-coalescing, typescript/strict-boolean-expressions, anti-slop/require-safety-comment-for-type-assertion
			body: (request.body as any) || undefined,
			headers,
			method: request.method,
			signal: this.abortController.signal,
			credentials: request.allowCrossSiteCredentials ? 'include' : undefined,
		}

		const abortStatus = { canceled: false, timedOut: false }

		// oxlint-disable-next-line typescript/prefer-nullish-coalescing, typescript/strict-boolean-expressions
		const minBytes = config.minBytesForProgressEvents || 0

		const pendingRequest = this.request(
			uri,
			request,
			requestType,
			init,
			controller,
			abortStatus,
			progressUpdated,
			headersReceived,
			minBytes,
		)

		// oxlint-disable-next-line typescript/promise-function-async
		const operation = new shaka.util.AbortableOperation(pendingRequest, () => {
			abortStatus.canceled = true
			controller.abort()

			return Promise.resolve()
		})

		const timeoutMs = request.retryParameters.timeout

		if (timeoutMs) {
			const timer = new shaka.util.Timer(() => {
				abortStatus.timedOut = true
				controller.abort()
				invariant.warn('[ShakaPlayerAdapter]', 'Request aborted due to timeout:', uri, requestType)
			})

			timer.tickAfter(timeoutMs / 1000)
			operation.finally(() => {
				timer.stop()
			})
		}

		return operation
	}

	// oxlint-disable-next-line eslint/max-params
	private async handleCachedRequest(
		requestMetadata: SabrRequestMetadata,
		uri: string,
		request: shaka.extern.Request,
		progressUpdated: shaka.extern.ProgressUpdated,
		headersReceived: shaka.extern.HeadersReceived,
		requestType: shaka.net.NetworkingEngine.RequestType,
	): Promise<shaka.extern.Response | null> {
		if (!requestMetadata.byteRange || !this.cacheManager) {
			return null
		}

		const segmentKey = createSegmentCacheKeyFromMetadata(requestMetadata)

		// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
		let arrayBuffer = (
			requestMetadata.isInit // oxlint-disable-line typescript/strict-boolean-expressions
				? this.cacheManager.getInitSegment(segmentKey)
				: this.cacheManager.getSegment(segmentKey)
		)?.buffer as ArrayBuffer

		// oxlint-disable-next-line typescript/no-unnecessary-condition, typescript/strict-boolean-expressions
		if (!arrayBuffer) {
			return null
		}

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (requestMetadata.isInit) {
			arrayBuffer = arrayBuffer.slice(
				requestMetadata.byteRange.start,
				requestMetadata.byteRange.end + 1,
			)
		}

		const headers = {
			// oxlint-disable-next-line typescript/prefer-nullish-coalescing, typescript/strict-boolean-expressions
			'content-type': requestMetadata.format?.mimeType?.split(';')[0] || '',
			'content-length': arrayBuffer.byteLength.toString(),
			'x-shaka-from-cache': 'true',
		}

		headersReceived(headers)
		progressUpdated(0, arrayBuffer.byteLength, 0)

		return makeResponse(headers, arrayBuffer, 200, uri, uri, request, requestType)
	}

	async #readResponse({
		uri,
		request,
		requestType,
		response,
		progressUpdated,
		minBytes,
		metadata,
	}: {
		uri: string
		request: shaka.extern.Request
		requestType: shaka.net.NetworkingEngine.RequestType
		response: Response
		progressUpdated: shaka.extern.ProgressUpdated
		minBytes: number
		metadata?: SabrRequestMetadata
	}): Promise<shaka.extern.Response> {
		const arrayBuffer = await readBody(response, progressUpdated, minBytes)
		this.#diagnostics.addBytes(response, new Uint8Array(arrayBuffer))
		this.#diagnostics.report({ uri, request, response, metadata, outcome: 'media' })

		return createShakaResponse({ uri, request, requestType, response, arrayBuffer })
	}

	async #fetchRequest(
		uri: string,
		init: RequestInit,
		request: shaka.extern.Request,
	): Promise<Response> {
		const started = performance.now()

		try {
			const response = await fetch(uri, init)
			this.#diagnostics.start(response, started)

			return response
		} catch (error) {
			this.#diagnostics.report({
				uri,
				request,
				metadata: this.requestMetadataManager?.getRequestMetadata(uri),
				started,
				errorMessage: requestErrorMessage(error),
				outcome: 'error',
			})
			throw error
		}
	}

	async #diagnosedUmpResponse(
		...args: Parameters<ShakaPlayerAdapter['handleUmpResponse']>
	): Promise<shaka.extern.Response> {
		const [response, metadata, uri, request] = args
		let outcome: 'media' | 'backoff' | 'error' = 'media'

		try {
			return await this.handleUmpResponse(...args)
		} catch (error) {
			outcome = error instanceof ServerBackoffError ? 'backoff' : 'error'

			if (outcome === 'error') {
				this.#diagnostics.report({
					uri,
					request,
					response,
					metadata,
					errorMessage: requestErrorMessage(error),
					outcome,
				})
			}

			throw error
		} finally {
			if (outcome !== 'error') {
				this.#diagnostics.report({ uri, request, response, metadata, outcome })
			}
		}
	}

	// oxlint-disable-next-line eslint/max-lines-per-function, eslint/max-params, eslint/max-statements
	private async handleUmpResponse(
		response: Response,
		requestMetadata: SabrRequestMetadata,
		uri: string,
		request: shaka.extern.Request,
		requestType: shaka.net.NetworkingEngine.RequestType,
		progressUpdated: shaka.extern.ProgressUpdated,
		abortController: AbortController,
		minBytes: number,
	): Promise<shaka.extern.Response> {
		let lastTime = Date.now()

		const umpProcessor = new SabrUmpProcessor(requestMetadata, this.cacheManager)
		const itags = this.#diagnostics.itagScanner()

		// oxlint-disable-next-line eslint/func-style
		const checkResultIntegrity = (result: UmpProcessingResult) => {
			if (
				!result.data &&
				(Boolean(requestMetadata.error) ||
					requestMetadata.streamInfo?.streamProtectionStatus?.status === 3) &&
				!requestMetadata.streamInfo?.sabrContextUpdate
			) {
				// Status 3 ends UMP processing early; count it like other empty attestation replies.
				if (hasUnresolvedAttestation(requestMetadata) && !requestMetadata.streamInfo?.redirect) {
					throw emptyResponseError()
				}

				throw createRecoverableError('Server streaming error', requestMetadata)
			}
		}

		// oxlint-disable-next-line eslint/func-style
		const shouldReturnEmptyResponse = () =>
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			requestMetadata.isSABR &&
			// oxlint-disable-next-line typescript/prefer-nullish-coalescing
			(requestMetadata.streamInfo?.redirect || requestMetadata.streamInfo?.sabrContextUpdate)

		const emptyResponseError = () => {
			const { streamInfo } = requestMetadata
			const delayMs = streamInfo?.nextRequestPolicy?.backoffTimeMs ?? 0

			if (
				// oxlint-disable-next-line typescript/strict-boolean-expressions
				requestMetadata.isSABR &&
				!requestMetadata.error &&
				streamInfo?.streamProtectionStatus?.status !== 3 &&
				delayMs > 0
			) {
				return new ServerBackoffError(delayMs, streamInfo?.nextRequestPolicy?.playbackCookie)
			}

			this.#diagnostics.seenItags(response, itags.itags)
			const count = requestMetadata.isSABR === true ? (this.#emptyResults.get(request) ?? 0) + 1 : 0
			this.#emptyResults.set(request, count)

			const error = createRecoverableError('Empty response with no redirect information', {
				...requestMetadata,
				sabrAttestationStall:
					count >= 2 &&
					hasUnresolvedAttestation(requestMetadata) &&
					requestedPlayerTimeMs(request) >= 50_000,
			})

			if (count >= 2) {
				error.severity = shaka.util.Error.Severity.CRITICAL
			}

			return error
		}

		// Fetch returning a ReadableStream response body is not currently
		// supported by all browsers.
		// Browser compatibility:
		// https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API
		// If it is not supported, returning the whole segment when
		// it's ready (as xhr)
		if (response.body) {
			const reader = response.body.getReader()

			let loaded = 0
			/*
			 * Progress counts every byte of the reply, not only the requested segment's: a reply can
			 * stream other segments first, and Shaka's stall timer must not cut it while data flows.
			 */
			let received = 0
			let lastReceived = 0
			let contentLength

			while (!abortController.signal.aborted) {
				let readObj

				try {
					// oxlint-disable-next-line eslint/no-await-in-loop
					readObj = await reader.read()
				} catch {
					// If we abort the request while reading, we'll get an error here. Just ignore it.
					break
				}

				const { value, done } = readObj

				this.#diagnostics.addBytes(response, value)

				if (done) {
					// If we got here, we read the whole response but there was no segment data; it means we must follow a
					// redirect, or handle protocol updates.
					// oxlint-disable-next-line typescript/strict-boolean-expressions
					if (shouldReturnEmptyResponse()) {
						return createShakaResponse({
							uri,
							request,
							requestType,
							response,
							arrayBuffer: undefined,
						})
					}

					throw emptyResponseError()
				}

				received += value.byteLength
				itags.push(value)
				// oxlint-disable-next-line eslint/no-await-in-loop
				const result = await umpProcessor.processChunk(value)

				const segmentInfo = umpProcessor.getSegmentInfo()

				if (segmentInfo) {
					// oxlint-disable-next-line typescript/prefer-nullish-coalescing, typescript/strict-boolean-expressions
					if (!contentLength) {
						contentLength = segmentInfo.mediaHeader.segmentLengthBytes
					}

					loaded += segmentInfo.lastChunkSize || 0
					segmentInfo.lastChunkSize = 0
				}

				const currentTime = Date.now()
				const chunkSize = received - lastReceived

				// If the time between last time and this time we got
				// progress event is long enough, or if a whole segment
				// is downloaded, call progressUpdated().
				if ((currentTime - lastTime > 100 && chunkSize >= minBytes) || result) {
					// If we have a result, check its integrity before attempting anything.
					if (result) {
						checkResultIntegrity(result)
					}

					const numBytesRemaining =
						// oxlint-disable-next-line typescript/strict-boolean-expressions
						result || !contentLength
							? 0
							: // oxlint-disable-next-line unicorn/prefer-number-coercion
								Math.max(0, Number.parseInt(contentLength, 10) - loaded)

					try {
						progressUpdated(currentTime - lastTime, chunkSize, numBytesRemaining)
					} catch {
						/** No-op */
					} finally {
						lastReceived = received
						lastTime = currentTime
					}
				}

				if (result) {
					abortController.abort()

					return createShakaResponse({
						uri,
						request,
						requestType,
						response,
						arrayBuffer: result.data,
					})
				}
			}

			// Unreachable if the loop is aborted correctly.
			throw createRecoverableError(
				'UMP stream processing was aborted but did not produce a result.',
				requestMetadata,
			)
		} else {
			const arrayBuffer = await response.arrayBuffer()
			const currentTime = Date.now()

			progressUpdated(currentTime - lastTime, arrayBuffer.byteLength, 0)

			this.#diagnostics.addBytes(response, new Uint8Array(arrayBuffer))
			itags.push(new Uint8Array(arrayBuffer))
			const result = await umpProcessor.processChunk(new Uint8Array(arrayBuffer))

			if (result) {
				checkResultIntegrity(result)

				return createShakaResponse({
					uri,
					request,
					requestType,
					response,
					arrayBuffer: result.data,
				})
			}

			// oxlint-disable-next-line typescript/strict-boolean-expressions
			if (shouldReturnEmptyResponse()) {
				return createShakaResponse({
					uri,
					request,
					requestType,
					response,
					arrayBuffer: undefined,
				})
			}

			throw emptyResponseError()
		}
	}

	// oxlint-disable-next-line eslint/max-lines-per-function, eslint/max-params
	private async request(
		uri: string,
		request: shaka.extern.Request,
		requestType: shaka.net.NetworkingEngine.RequestType,
		init: RequestInit,
		abortController: AbortController,
		abortStatus: { canceled: boolean; timedOut: boolean },
		progressUpdated: shaka.extern.ProgressUpdated,
		headersReceived: shaka.extern.HeadersReceived,
		minBytes: number,
	): Promise<shaka.extern.Response> {
		try {
			const requestMetadata = this.requestMetadataManager?.getRequestMetadata(uri)

			// Check the cache first.
			if (requestMetadata) {
				const cachedResponse = await this.handleCachedRequest(
					requestMetadata,
					uri,
					request,
					progressUpdated,
					headersReceived,
					requestType,
				)

				if (cachedResponse) {
					return cachedResponse
				}
			}

			let response = await this.#fetchRequest(uri, init, request)
			headersReceived(headersToGenericObject(response.headers))

			for (let attempt = 0; ; attempt += 1) {
				if (
					!requestMetadata ||
					init.method === 'HEAD' ||
					response.headers.get('content-type') !== 'application/vnd.yt-ump'
				) {
					break
				}

				// Ordinary network retries reuse metadata; only this response's parts may classify it.
				requestMetadata.streamInfo = undefined
				requestMetadata.error = undefined

				try {
					// oxlint-disable-next-line eslint/no-await-in-loop
					return await this.#diagnosedUmpResponse(
						response,
						requestMetadata,
						uri,
						request,
						requestType,
						progressUpdated,
						abortController,
						minBytes,
					)
				} catch (error) {
					if (!(error instanceof ServerBackoffError) || attempt >= MAX_BACKOFF_RETRIES) {
						throw error instanceof ServerBackoffError
							? createRecoverableError(error.message)
							: error
					}

					invariant.log('[ShakaPlayerAdapter]', error.message, '- retrying', uri)
					// oxlint-disable-next-line eslint/no-await-in-loop
					await wait(error.delayMs, abortController.signal)
					init.body = withPlaybackCookie(init.body, error.playbackCookie)
					// oxlint-disable-next-line eslint/no-await-in-loop
					response = await this.#fetchRequest(uri, init, request)
				}
			}

			return await this.#readResponse({
				uri,
				request,
				requestType,
				response,
				progressUpdated,
				minBytes,
				metadata: requestMetadata,
			})
		} catch (error) {
			if (abortStatus.canceled) {
				throw new shaka.util.Error(
					shaka.util.Error.Severity.RECOVERABLE,
					shaka.util.Error.Category.NETWORK,
					shaka.util.Error.Code.OPERATION_ABORTED,
					uri,
					requestType,
				)
			} else if (abortStatus.timedOut) {
				throw new shaka.util.Error(
					shaka.util.Error.Severity.RECOVERABLE,
					shaka.util.Error.Category.NETWORK,
					shaka.util.Error.Code.TIMEOUT,
					uri,
					requestType,
				)
			}

			// Keep the empty-response cutoff critical so NetworkingEngine stops retrying this request.
			if (error instanceof shaka.util.Error && isCriticalHttpError(error)) {
				throw error
			}

			throw new shaka.util.Error(
				shaka.util.Error.Severity.RECOVERABLE,
				shaka.util.Error.Category.NETWORK,
				shaka.util.Error.Code.HTTP_ERROR,
				uri,
				error,
				requestType,
			)
		}
	}

	// oxlint-disable-next-line typescript/explicit-module-boundary-types
	public getPlayerTime() {
		playerInvariant(this.player, 'Player not initialized')

		// oxlint-disable-next-line typescript/prefer-nullish-coalescing, typescript/strict-boolean-expressions
		return this.player.getMediaElement()?.currentTime || 0
	}

	// oxlint-disable-next-line typescript/explicit-module-boundary-types
	public getPlaybackRate() {
		playerInvariant(this.player, 'Player not initialized')

		return this.player.getPlaybackRate()
	}

	// oxlint-disable-next-line typescript/explicit-module-boundary-types
	public getBandwidthEstimate() {
		playerInvariant(this.player, 'Player not initialized')

		return this.player.getStats().estimatedBandwidth
	}

	public getActiveTrackFormats(
		activeFormat: SabrFormat,
		sabrFormats: SabrFormat[],
	): ReturnType<SabrPlayerAdapter['getActiveTrackFormats']> {
		playerInvariant(this.player, 'Player not initialized')

		const id = representationId(activeFormat)
		const isVideo = Boolean(activeFormat.width)

		// oxlint-disable-next-line eslint/func-style
		const contains = (track: shaka.extern.Track) =>
			id === (isVideo ? track.originalVideoId : track.originalAudioId)

		const tracks: shaka.extern.Track[] = this.player.getVariantTracks()

		if (tracks.length === 0) {
			if (this.#lastActiveFormats) {
				return this.#lastActiveFormats
			}

			throw new ActiveFormatsUnavailableError()
		}

		const playing = tracks.find((track) => track.active)

		// Many variants contain the requested format, one per counterpart (every audio language for a
		// video format, ...). Declaring a counterpart other than the one being played makes the server
		// hold back media, so prefer the playing variant, then one that keeps its counterpart.
		const activeVariant =
			(playing && contains(playing) ? playing : undefined) ??
			(playing &&
				tracks.find(
					(track) =>
						contains(track) &&
						(isVideo
							? track.originalAudioId === playing.originalAudioId
							: track.originalVideoId === playing.originalVideoId),
				)) ??
			tracks.find((t) => contains(t))

		if (!activeVariant) {
			throw new ActiveFormatsUnavailableError()
		}

		const formatMap = new Map(sabrFormats.map((format) => [representationId(format), format]))

		const formats = {
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			videoFormat: activeVariant.originalVideoId
				? formatMap.get(activeVariant.originalVideoId)
				: undefined,
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			audioFormat: activeVariant.originalAudioId
				? formatMap.get(activeVariant.originalAudioId)
				: undefined,
		}

		if (!formats.videoFormat && !formats.audioFormat) {
			throw new ActiveFormatsUnavailableError()
		}

		this.#lastActiveFormats = formats

		return formats
	}

	public registerRequestInterceptor(interceptor: RequestFilter): void {
		playerInvariant(this.player, 'Player not initialized')

		const networkingEngine = this.player.getNetworkingEngine()

		if (!networkingEngine) {
			return
		}

		const originalRequests = new WeakMap<
			shaka.extern.Request,
			{ uri: string; method: string; body: shaka.extern.Request['body'] }
		>()

		this.requestFilter = async (type, request, context) => {
			if (type !== shaka.net.NetworkingEngine.RequestType.SEGMENT) {
				return
			}

			const original = originalRequests.get(request)

			// Shaka reuses the rewritten request object when it reruns filters for a retry.
			if (original) {
				request.uris = [original.uri]
				request.method = original.method
				request.body = original.body
			} else {
				originalRequests.set(request, {
					uri: request.uris[0],
					method: request.method,
					body: request.body,
				})
			}

			if (!isGoogleVideoUrl(request.uris[0])) {
				return
			}

			this.#diagnostics.segment(request, context)

			this.#formatErrors.delete(request)

			const modifiedRequest = await this.#interceptRequest(interceptor, request, context)

			if (modifiedRequest) {
				request.uris = modifiedRequest.url ? [modifiedRequest.url] : request.uris
				request.method = modifiedRequest.method || request.method
				// oxlint-disable-next-line typescript/no-unnecessary-condition, typescript/strict-boolean-expressions
				request.headers = modifiedRequest.headers || request.headers
				// oxlint-disable-next-line typescript/prefer-nullish-coalescing
				request.body = modifiedRequest.body || request.body
			}

			this.#diagnostics.prepared(request, this.player)
		}

		networkingEngine.registerRequestFilter(this.requestFilter)
	}

	async #interceptRequest(
		interceptor: RequestFilter,
		request: shaka.extern.Request,
		context?: shaka.extern.RequestContext,
	) {
		try {
			return await interceptor({
				headers: request.headers,
				url: request.uris[0],
				method: request.method,
				segment: {
					getStartTime: () => context?.segment?.getStartTime() ?? null,
					isInit: () => !context?.segment,
				},
				body: request.body,
			})
		} catch (error) {
			if (!(error instanceof ActiveFormatsUnavailableError)) {
				throw error
			}

			this.#formatErrors.set(request, error)

			return null
		}
	}

	public registerResponseInterceptor(interceptor: ResponseFilter): void {
		playerInvariant(this.player, 'Player not initialized')
		const networkingEngine = this.player.getNetworkingEngine()

		if (!networkingEngine) {
			return
		}

		this.responseFilter = async (type, response, context) => {
			if (
				type !== shaka.net.NetworkingEngine.RequestType.SEGMENT ||
				!isGoogleVideoUrl(response.uri)
			) {
				return
			}

			const modifiedResponse = await interceptor({
				url: response.originalRequest.uris[0],
				method: response.originalRequest.method,
				headers: response.headers,
				data: response.data,
				makeRequest: async (url: string, headers: Record<string, string>) => {
					// oxlint-disable-next-line typescript/no-non-null-assertion
					const { retryParameters } = this.player!.getConfiguration().streaming
					const redirectRequest = shaka.net.NetworkingEngine.makeRequest([url], retryParameters)
					Object.assign(redirectRequest.headers, headers)

					const requestOperation = networkingEngine.request(type, redirectRequest, context)
					// oxlint-disable-next-line typescript/no-unsafe-assignment
					const redirectResponse = await requestOperation.promise

					return {
						// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
						url: redirectResponse.uri,
						// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
						method: redirectResponse.originalRequest.method,
						// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
						headers: redirectResponse.headers,
						// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
						data: redirectResponse.data,
					}
				},
			})

			if (modifiedResponse) {
				response.data = modifiedResponse.data ?? response.data
				Object.assign(response.headers, modifiedResponse.headers)
			}
		}

		networkingEngine.registerResponseFilter(this.responseFilter)
	}

	public dispose(): void {
		if (this.abortController) {
			this.abortController.abort()
			this.abortController = undefined
		}

		if (this.player) {
			const networkingEngine = this.player.getNetworkingEngine()

			if (networkingEngine && this.requestFilter && this.responseFilter) {
				networkingEngine.unregisterRequestFilter(this.requestFilter)
				networkingEngine.unregisterResponseFilter(this.responseFilter)
			}

			// Put Shaka's own fetch plugin back, or later non-SABR loads would have no HTTP handler.
			for (const scheme of ['http', 'https']) {
				shaka.net.NetworkingEngine.unregisterScheme(scheme)
				shaka.net.NetworkingEngine.registerScheme(
					scheme,
					shaka.net.HttpFetchPlugin.parse.bind(shaka.net.HttpFetchPlugin),
					shaka.net.NetworkingEngine.PluginPriority.PREFERRED,
					true,
				)
			}

			shaka.net.NetworkingEngine.unregisterScheme('sabr')

			this.player = null
		}
	}
}
