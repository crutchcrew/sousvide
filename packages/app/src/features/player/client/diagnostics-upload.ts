import type { DiagnosticEvent } from '@sousvide/player/diagnostics'
import type { DiagnosticsContext, DiagnosticsSink } from '@sousvide/player/engine/diagnostics'

const ENDPOINT = '/player/diagnostics'

const MAX_BYTES = 64 * 1024

/**
 * Uploads a load's diagnostic events to `/player/diagnostics`: a bounded queue that acknowledges
 * events only after a successful upload.
 */
export class DiagnosticsUpload implements DiagnosticsSink {
	readonly #context: () => DiagnosticsContext
	readonly #events: DiagnosticEvent[] = []
	readonly #eventSizes: number[] = []
	#eventBytes = 0
	#lastFlush = -Infinity
	#uploading = false
	#pendingFlush = false
	#disposed = false
	#flushTimer: ReturnType<typeof setTimeout> | undefined

	public constructor(context: () => DiagnosticsContext) {
		this.#context = context
	}

	public record(event: DiagnosticEvent): void {
		this.#events.push(event)
		const size = new TextEncoder().encode(JSON.stringify(event)).byteLength + 1
		this.#eventSizes.push(size)
		this.#eventBytes += size
		this.#trim()
	}

	#batch() {
		return {
			...this.#context(),
			userAgent: navigator.userAgent.slice(0, 1024),
			events: this.#events,
		}
	}

	#trim(): void {
		const overhead = new TextEncoder().encode(
			JSON.stringify({ ...this.#batch(), events: [] }),
		).byteLength

		while (
			this.#events.length > 0 &&
			(this.#events.length > 500 || this.#eventBytes + overhead > MAX_BYTES)
		) {
			this.#events.shift()
			this.#eventBytes -= this.#eventSizes.shift() ?? 0
		}
	}

	#acknowledge(events: DiagnosticEvent[]): void {
		const sent = new Set(events)

		while (this.#events.length > 0 && sent.has(this.#events[0])) {
			this.#events.shift()
			this.#eventBytes -= this.#eventSizes.shift() ?? 0
		}
	}

	public flush(beacon = false): void {
		if (this.#events.length === 0) {
			return
		}

		this.#trim()
		const events = [...this.#events]

		const payload = new Blob([JSON.stringify({ ...this.#batch(), events })], {
			type: 'application/json',
		})

		if (events.length === 0) {
			return
		}

		try {
			if (beacon && navigator.sendBeacon(ENDPOINT, payload)) {
				this.#acknowledge(events)

				return
			}
		} catch {
			// A rejected beacon still gets a chance through the throttled upload path.
		}

		this.#pendingFlush = true

		if (this.#uploading) {
			return
		}

		const delay = 5000 - (performance.now() - this.#lastFlush)

		if (delay > 0) {
			this.#flushTimer ??= setTimeout(() => {
				this.#flushTimer = undefined
				this.flush()
			}, delay)

			return
		}

		clearTimeout(this.#flushTimer)
		this.#flushTimer = undefined
		this.#pendingFlush = false
		this.#lastFlush = performance.now()
		this.#uploading = true
		this.#upload(payload, events).catch(() => {
			// Diagnostics must never affect playback, including an unexpected instrumentation error.
		})
	}

	async #upload(payload: Blob, events: DiagnosticEvent[]): Promise<void> {
		try {
			const response = await fetch(ENDPOINT, { method: 'POST', body: payload, keepalive: true })

			if (response.ok) {
				this.#acknowledge(events)
			}
		} catch {
			// Retain events while offline or when the browser's keepalive byte budget is full.
		} finally {
			this.#uploading = false

			if (this.#pendingFlush && !this.#disposed) {
				this.flush()
			}
		}
	}

	public dispose(): void {
		this.flush(true)
		clearTimeout(this.#flushTimer)
		this.#disposed = true
	}
}
