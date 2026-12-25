import type { Protocol } from '@sousvide/player/playback'
import * as v from 'valibot'

import { ticketHeaders } from '#/lib/playback-ticket'
import { isPrivateSession } from '#/lib/private-session'
import {
	SPONSORBLOCK_ACTIONS,
	SPONSORBLOCK_CATEGORIES,
	type SponsorBlockSegment,
} from '#/lib/sponsorblock'

import type { WatchDocument, WatchPart, WatchPatch, WatchPatchResult } from '../api'

/** A request for parts that the server refused as a whole; `status` is its HTTP status. */
export class WatchPartsError extends Error {
	public readonly status: number

	public constructor(status: number) {
		super(`The watch document answered ${status}`)
		this.name = 'WatchPartsError'
		this.status = status
	}
}

interface PartsRequest {
	/** The protocol to resolve `playback` over; the best one for the video otherwise. */
	protocol?: Protocol
	/** Default: the page's ticket. */
	headers?: Record<string, string>
	signal?: AbortSignal
}

/**
 * `GET /api/watch/<id>?parts=`: the named parts of the watch document. A part that failed is null
 * with its error in `errors`; the request itself rejects only when the server refuses it as a
 * whole (`WatchPartsError`) or the network fails.
 */
export async function fetchWatchParts(
	videoId: string,
	parts: readonly WatchPart[],
	{ protocol, headers = ticketHeaders(), signal }: PartsRequest = {},
): Promise<WatchDocument> {
	const query = new URLSearchParams({ parts: parts.join(',') })

	if (protocol !== undefined) {
		query.set('protocol', protocol)
	}

	return fetchWatchDocument(`/api/watch/${encodeURIComponent(videoId)}?${query}`, {
		headers,
		signal,
	})
}

/** Only the whole watch document mints a ticket. Ask for it once a renewal is refused. */
export async function fetchWatchTicket(
	videoId: string,
	signal: AbortSignal,
): Promise<{ ticket: string | null } | { limited: boolean }> {
	const document = await fetchWatchDocument(`/api/watch/${encodeURIComponent(videoId)}`, {
		headers: {},
		signal,
	})

	const { ticket, errors } = document

	if (ticket !== undefined && ticket !== null) {
		return { ticket }
	}

	if (errors.ticket === undefined && errors.playback === undefined) {
		return { ticket: null }
	}

	return {
		limited: errors.ticket?.code === 'RATE_LIMITED' || errors.playback?.code === 'RATE_LIMITED',
	}
}

async function fetchWatchDocument(url: string, options: RequestInit): Promise<WatchDocument> {
	const response = await fetch(url, options)

	if (!response.ok) {
		throw new WatchPartsError(response.status)
	}

	// SAFETY: our own route answers this document for a 200.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- See above.
	return (await response.json()) as WatchDocument
}

const segments = v.array(
	v.object({
		id: v.string(),
		category: v.picklist(SPONSORBLOCK_CATEGORIES),
		action: v.picklist(SPONSORBLOCK_ACTIONS),
		start: v.number(),
		end: v.number(),
	}),
)

/** The `segments` part as the player uses it. */
interface PlayerSegments {
	segments: SponsorBlockSegment[]
	/** The lookup missed the document's time budget: asking for `segments` alone, which waits for it, is worth one more request. */
	late: boolean
}

/** Any failure is "no segments": the player must work the same without them. */
export function segmentsOf(document: Pick<WatchDocument, 'segments' | 'pending'>): PlayerSegments {
	const parsed = v.safeParse(segments, document.segments ?? [])

	return {
		segments: parsed.success ? parsed.output : [],
		late: document.pending.includes('segments'),
	}
}

/** A position still unanswered after this has failed, so the ones waiting behind it can go. */
const PROGRESS_TIMEOUT_MS = 15_000

/**
 * `PATCH /api/watch/<id>`: writes the viewer's state for the video and answers it, or null when
 * the write failed. A position is sent with `keepalive`, so the request outlives the page and the
 * last one still lands when the tab closes (`sendBeacon` can only POST). The answer is always read
 * to the end: the browser keeps an uncached (`no-store`) one open until its body is.
 *
 * In a private session the watch and the position, which the player sends by itself, are not sent. A
 * rating is the viewer's own choice and is.
 */
export async function patchWatch(
	videoId: string,
	patch: WatchPatch,
): Promise<WatchPatchResult | null> {
	if ((patch.played === true || patch.progress !== undefined) && isPrivateSession()) {
		return null
	}

	try {
		const response = await fetch(`/api/watch/${encodeURIComponent(videoId)}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(patch),
			...(patch.progress !== undefined && {
				keepalive: true,
				signal: AbortSignal.timeout(PROGRESS_TIMEOUT_MS),
			}),
		})

		const body: unknown = await response.json()

		// SAFETY: our own route answers this shape for a 200.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- See above.
		return response.ok ? (body as WatchPatchResult) : null
	} catch {
		return null
	}
}
