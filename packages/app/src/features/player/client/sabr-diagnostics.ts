import type shaka from '@crutchcrew/shaka'
import { VideoPlaybackAbrRequest } from 'googlevideo/protos'
import type { SabrRequestMetadata } from 'googlevideo/sabr-streaming-adapter'

import type { DiagnosticEvent } from '../diagnostics'
import type { PlaybackDiagnostics } from './diagnostics'
import { SabrItagScanner } from './sabr-itag-scanner'

const NO_ITAGS: Pick<SabrItagScanner, 'itags' | 'push'> = {
	itags: [],
	push() {
		// Diagnostics are off, so replies are not scanned.
	},
}

interface RequestSummary {
	uri: string
	request: shaka.extern.Request
	response?: Response
	metadata?: SabrRequestMetadata
	started?: number
	errorMessage?: string
	outcome: 'media' | 'backoff' | 'error'
}

/** Keeps instrumentation failures out of the segment response path. */
export class SabrDiagnostics {
	readonly #diagnostics: PlaybackDiagnostics | undefined
	readonly #seenItags = new WeakMap<Response, number[]>()
	readonly #bytes = new WeakMap<Response, number>()
	readonly #started = new WeakMap<Response, number>()
	readonly #attempts = new WeakMap<shaka.extern.Request, number>()
	readonly #segments = new WeakMap<
		shaka.extern.Request,
		{ segmentStart?: number; isInit: boolean }
	>()

	readonly #prepared = new WeakMap<shaka.extern.Request, Partial<DiagnosticEvent>>()

	public constructor(diagnostics?: PlaybackDiagnostics) {
		this.#diagnostics = diagnostics
	}

	public segment(request: shaka.extern.Request, context?: shaka.extern.RequestContext): void {
		if (this.#diagnostics) {
			this.#segments.set(request, {
				segmentStart: context?.segment?.getStartTime() ?? undefined,
				isInit: !context?.segment,
			})
		}
	}

	public prepared(request: shaka.extern.Request, player: shaka.Player | null): void {
		if (!this.#diagnostics || !player) {
			return
		}

		try {
			const { body } = request

			const abr =
				body instanceof ArrayBuffer || ArrayBuffer.isView(body)
					? VideoPlaybackAbrRequest.decode(
							body instanceof ArrayBuffer
								? new Uint8Array(body)
								: new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
						)
					: undefined

			const video = player.getMediaElement()

			this.#prepared.set(request, {
				tracks: player.getVariantTracks().length,
				remote: player.isRemotePlayback(),
				remoteState: video && 'remote' in video ? video.remote.state : undefined,
				activeAudioItag: abr?.selectedAudioFormatIds[0]?.itag,
				activeVideoItag: abr?.selectedVideoFormatIds[0]?.itag,
			})
		} catch {
			// Instrumentation must never interrupt request construction.
		}
	}

	public start(response: Response, started: number): void {
		if (this.#diagnostics) {
			this.#started.set(response, started)
		}
	}

	/** Scanning UMP headers costs a pass over every chunk, so it only runs when diagnostics are on. */
	public itagScanner(): Pick<SabrItagScanner, 'itags' | 'push'> {
		return this.#diagnostics ? new SabrItagScanner() : NO_ITAGS
	}

	public addBytes(response: Response, value: Uint8Array | undefined): void {
		if (this.#diagnostics && value) {
			this.#bytes.set(response, (this.#bytes.get(response) ?? 0) + value.byteLength)
		}
	}

	public seenItags(response: Response, itags: number[]): void {
		if (this.#diagnostics) {
			this.#seenItags.set(response, itags.slice(0, 10))
		}
	}

	public report(summary: RequestSummary): void {
		if (!this.#diagnostics || summary.metadata?.isSABR !== true) {
			return
		}

		try {
			this.#record(summary)
		} catch {
			// Diagnostics must not change whether Shaka retries or accepts a response.
		}
	}

	#record({
		uri,
		request,
		response,
		metadata,
		started,
		errorMessage,
		outcome,
	}: RequestSummary): void {
		const attempt = (this.#attempts.get(request) ?? 0) + 1
		this.#attempts.set(request, attempt)
		const header = metadata?.streamInfo?.mediaHeader
		const segment = this.#segments.get(request)
		const rn = new URL(uri, location.origin).searchParams.get('rn')
		const result = SabrDiagnostics.#result({ metadata, outcome, response, errorMessage })

		this.#diagnostics?.record('sabr-request', {
			...this.#prepared.get(request),
			sabrErrorType: metadata?.error?.sabrError?.type?.slice(0, 128),
			rn: rn === null ? undefined : Number(rn),
			itag: metadata?.format?.itag,
			seenItags: response ? this.#seenItags.get(response) : undefined,
			segmentStart:
				segment?.segmentStart ??
				(header?.startMs === undefined ? undefined : Number(header.startMs) / 1000),
			isInit: metadata?.isInit ?? segment?.isInit,
			...this.#responseSummary(response, started),
			attempt,
			...result,
		})
	}

	#responseSummary(response: Response | undefined, started: number | undefined) {
		return {
			status: response?.status ?? 0,
			bytes: response ? (this.#bytes.get(response) ?? 0) : 0,
			ms: Math.max(
				0,
				performance.now() -
					(started ?? (response && this.#started.get(response)) ?? performance.now()),
			),
		}
	}

	static #result({
		metadata,
		outcome,
		response,
		errorMessage,
	}: Pick<RequestSummary, 'metadata' | 'outcome' | 'response' | 'errorMessage'>): Pick<
		DiagnosticEvent,
		'outcome' | 'message'
	> {
		if (metadata?.error || (response?.status ?? 0) >= 400 || outcome === 'error') {
			// The server accepts only fixed labels, so no free-form text (URLs, tokens) reaches its logs.
			const empty = errorMessage === 'Empty response with no redirect information'
			const message = empty ? 'Empty response' : 'Server streaming error'

			return { outcome: 'error', message: response ? message : 'Network error' }
		}

		if (outcome === 'backoff') {
			return { outcome, message: 'Server backoff' }
		}

		if (metadata?.streamInfo?.redirect) {
			return { outcome: 'redirect' }
		}

		if (!metadata?.streamInfo?.mediaHeader) {
			return { outcome: 'empty', message: 'Empty response' }
		}

		return { outcome: 'media' }
	}
}
