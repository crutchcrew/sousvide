import type shaka from '@crutchcrew/shaka'
import * as v from 'valibot'

import type { DiagnosticEvent, DiagnosticProtocol, DiagnosticType } from '../diagnostics'
import { observePlayback } from './diagnostics-events'

const numericDatum = v.pipe(v.number(), v.finite())

const shakaError = v.object({
	code: v.number(),
	category: v.number(),
	severity: v.number(),
	data: v.array(v.unknown()),
})

function createSessionId(): string {
	// RandomUUID is missing in insecure contexts even when getRandomValues is available.
	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Browser API presence and callability are required to use randomUUID safely.
	if (typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID()
	}

	const bytes = crypto.getRandomValues(new Uint8Array(16))
	bytes[6] = 64 + (bytes[6] % 16)
	bytes[8] = 128 + (bytes[8] % 64)
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** What a load's events belong to: its session, video and current protocol. */
export interface DiagnosticsContext {
	sessionId: string
	videoId: string
	protocol: DiagnosticProtocol
}

/**
 * Takes one load's events as they happen. `flush` asks for what it holds to be sent; `beacon` when
 * the page may be going away. Disposed with the load.
 */
export interface DiagnosticsSink {
	record: (event: DiagnosticEvent) => void
	flush: (beacon: boolean) => void
	dispose: () => void
}

/** Opens a load's sink; `context` reads the load's context when the sink needs it. */
export type DiagnosticsListener = (context: () => DiagnosticsContext) => DiagnosticsSink

/** Created only for opted-in playback, and replaced for every load. */
export class PlaybackDiagnostics {
	readonly #sessionId = createSessionId()
	readonly #started = performance.now()
	readonly #videoId: string
	readonly #video: HTMLVideoElement
	readonly #listeners = new AbortController()
	readonly #removePlayerListeners: (() => void)[] = []
	#disposed = false
	#protocol: DiagnosticProtocol
	readonly #stallFlushDelayMs: number
	readonly #sink: DiagnosticsSink
	readonly #interval: ReturnType<typeof setInterval>
	#stallTimer: ReturnType<typeof setTimeout> | undefined
	#stallStarted: number | null = null
	#player: shaka.Player | null = null
	#mediaSource: EventTarget | null = null

	public constructor(
		video: HTMLVideoElement,
		videoId: string,
		{
			protocol,
			listener,
			stallFlushDelayMs = 3001,
		}: { protocol: DiagnosticProtocol; listener: DiagnosticsListener; stallFlushDelayMs?: number },
	) {
		this.#stallFlushDelayMs = stallFlushDelayMs
		this.#video = video
		this.#videoId = videoId
		this.#protocol = protocol
		this.#sink = listener(() => ({
			sessionId: this.#sessionId,
			videoId: this.#videoId,
			protocol: this.#protocol,
		}))
		this.#interval = setInterval(() => {
			this.flush()
		}, 60_000)
		observePlayback({
			video,
			signal: this.#listeners.signal,
			record: (type, fields) => {
				this.record(type, fields)
			},
			flush: () => {
				this.flush(true)
			},
			snapshot: () => this.#snapshot(),
		})
	}

	public setProtocol(protocol: DiagnosticProtocol): void {
		this.#protocol = protocol
	}

	public attach(player: shaka.Player): void {
		this.#player = player

		const listen = (
			target: shaka.Player | shaka.net.NetworkingEngine,
			type: string,
			listener: (event: Event) => void,
		) => {
			target.addEventListener(type, listener)
			this.#removePlayerListeners.push(() => {
				target.removeEventListener(type, listener)
			})
		}

		for (const type of ['adaptation', 'variantchanged']) {
			listen(player, type, () => {
				this.record('variant', this.#snapshot())
			})
		}

		const networking = player.getNetworkingEngine()

		if (networking) {
			listen(networking, 'retry', () => {
				this.record('retry')
			})
		}

		listen(player, 'error', (event: Event) => {
			if (!('detail' in event)) {
				return
			}

			const parsed = v.safeParse(shakaError, event.detail)

			if (!parsed.success) {
				return
			}

			const { code, category, severity, data } = parsed.output
			this.record('shaka-error', {
				code,
				category,
				severity,
				data: data.filter((value): value is number => v.is(numericDatum, value)).slice(0, 20),
			})
			this.flush()
		})
		listen(player, 'loaded', () => {
			this.#attachMediaSource(player)
		})
	}

	#attachMediaSource(player: shaka.Player): void {
		if (!('ManagedMediaSource' in globalThis)) {
			return
		}

		// Shaka owns the source; feature-check its private reference instead of replacing browser constructors.
		// oxlint-disable-next-line anti-slop/no-reflect-get -- Shaka's private field, validated as an object below.
		const engine: unknown = Reflect.get(player, 'mediaSourceEngine_')

		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Feature detection for Shaka's private media source API.
		if (typeof engine !== 'object' || engine === null || !('mediaSource_' in engine)) {
			return
		}

		// oxlint-disable-next-line eslint/no-underscore-dangle -- Shaka exposes its media source only through this private field.
		const source = engine.mediaSource_

		if (!(source instanceof EventTarget) || source === this.#mediaSource) {
			return
		}

		this.#mediaSource = source

		for (const type of ['startstreaming', 'endstreaming'] as const) {
			source.addEventListener(
				type,
				() => {
					this.record(type, this.#snapshot())
				},
				{ signal: this.#listeners.signal },
			)
		}
	}

	#snapshot(): Omit<DiagnosticEvent, 't' | 'type'> {
		const video = this.#video
		const variant = this.#player?.getVariantTracks().find((track) => track.active)

		return {
			currentTime: video.currentTime,
			buffered: Array.from({ length: Math.min(video.buffered.length, 100) }, (_, index) => [
				video.buffered.start(index),
				video.buffered.end(index),
			]),
			readyState: video.readyState,
			height: variant?.height ?? undefined,
			bandwidth: variant?.bandwidth,
			estimatedBandwidth: this.#player?.getStats().estimatedBandwidth,
		}
	}

	public record(type: DiagnosticType, fields: Omit<DiagnosticEvent, 't' | 'type'> = {}): void {
		if (this.#disposed) {
			return
		}

		const finiteFields = Object.fromEntries(
			Object.entries(fields).filter(
				([, value]) => value !== Infinity && value !== -Infinity && !Number.isNaN(value),
			),
		)

		const event = { ...finiteFields, t: performance.now() - this.#started, type }
		this.#sink.record(event)
	}

	public stall(buffering: boolean): void {
		if (buffering && this.#stallStarted === null) {
			this.#stallStarted = performance.now()
			this.record('stall-start', this.#snapshot())
			this.#stallTimer = setTimeout(() => {
				this.record('stall-timeout', {
					...this.#snapshot(),
					durationMs: performance.now() - (this.#stallStarted ?? performance.now()),
				})
				this.flush()
			}, this.#stallFlushDelayMs)
		} else if (!buffering && this.#stallStarted !== null) {
			this.record('stall-end', {
				...this.#snapshot(),
				durationMs: performance.now() - this.#stallStarted,
			})
			this.#stallStarted = null
			clearTimeout(this.#stallTimer)
		}
	}

	public flush(beacon = false): void {
		this.#sink.flush(beacon)
	}

	public dispose(): void {
		this.#sink.dispose()
		clearInterval(this.#interval)
		clearTimeout(this.#stallTimer)
		this.#listeners.abort()
		this.#disposed = true

		for (const remove of this.#removePlayerListeners) {
			remove()
		}
	}
}
