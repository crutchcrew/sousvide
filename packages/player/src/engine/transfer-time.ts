import type shaka from '@crutchcrew/shaka'

/*
 * The least time a sample is credited since the response headers. A body that arrives faster was
 * mostly buffered before the headers were reported, so its rate says nothing about the link.
 */
const MIN_TRANSFER_MS = 50

/** The timing of one bandwidth sample Shaka reports: a progress event of a segment request. */
interface SampleTiming {
	/** Milliseconds since the previous progress event of the request, or since it was sent. */
	deltaTimeMs: number
	/** `Date.now()` when Shaka sent the request. */
	requestStartTime?: number | null
	/** Milliseconds from sending the request to its response headers. */
	timeToFirstByte?: number | null
	/** `Date.now()` when Shaka reports the sample. */
	now: number
}

/**
 * The sample's time in milliseconds without the request latency. Shaka's fetch plugin times the
 * first progress event from the request, so a short live segment's one sample is mostly latency
 * and measures far below the link. The SABR adapter times it from the headers already; later
 * events are always transfer only. So the time is at most the time since the headers, but at
 * least 50 ms of it (`MIN_TRANSFER_MS`), and never more than Shaka's: no sample is dropped, and
 * none reads slower than Shaka has it. Without a request timing it is Shaka's.
 */
export function transferTimeMs({
	deltaTimeMs,
	requestStartTime,
	timeToFirstByte,
	now,
}: SampleTiming): number {
	if (
		requestStartTime === null ||
		requestStartTime === undefined ||
		timeToFirstByte === null ||
		timeToFirstByte === undefined
	) {
		return deltaTimeMs
	}

	const sinceHeadersMs = now - requestStartTime - timeToFirstByte

	return Math.min(deltaTimeMs, Math.max(sinceHeadersMs, MIN_TRANSFER_MS))
}

/** `transferTimeMs` for a segment sample Shaka reports to its ABR manager. */
export function shakaSampleTimeMs(
	deltaTimeMs: number,
	request: shaka.extern.Request | undefined,
	// Wall-clock time, the clock of Shaka's `request.requestStartTime`.
	now = Date.now(),
): number {
	return transferTimeMs({
		deltaTimeMs,
		requestStartTime: request?.requestStartTime,
		timeToFirstByte: request?.timeToFirstByte,
		now,
	})
}
