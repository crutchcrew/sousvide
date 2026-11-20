/**
 * Pure helper for extending a YouTube live DASH SegmentTimeline back to the start of the DVR window.
 *
 * YouTube live manifests advertise only a few segments (`SegmentTimeline`, `startNumber = N`), but
 * the CDN serves every segment since broadcast start (`sq=0` → HTTP 200). This module prepends the
 * missing segments so Shaka exposes up to `windowSecs` of seek range (12 h at most) or the whole
 * stream when it is shorter.
 *
 * The segment length is read from the manifest (`S@d`, in `timescale` units; 5 s on most streams, 2 s
 * on some), and the prefix is anchored backwards from the first advertised segment's start time, so
 * it ends exactly where the advertised timeline begins.
 */

/** Subset of shaka.extern.xml.Node used in this module. */
export interface TXmlNode {
	tagName: string
	/** A lookup can miss, though Shaka types every attribute as present. */
	attributes: Record<string, string | undefined>
	children: TXmlNode[]
	parent: TXmlNode | null
}

export interface LiveDvrOpts {
	/** How far back the seek range should reach, in seconds (the server sends at most 12 h). */
	windowSecs: number
}

function findChild(node: TXmlNode, tagName: string): TXmlNode | undefined {
	for (const child of node.children) {
		// oxlint-disable-next-line anti-slop/no-runtime-typeof
		if (typeof child !== 'string' && child.tagName === tagName) {
			return child
		}
	}

	return undefined
}

function filterChildren(node: TXmlNode, tagName: string): TXmlNode[] {
	// oxlint-disable-next-line anti-slop/no-runtime-typeof
	return node.children.filter((c): c is TXmlNode => typeof c !== 'string' && c.tagName === tagName)
}

function makeNode(tagName: string, attrs: Record<string, string>): TXmlNode {
	return { tagName, attributes: attrs, children: [], parent: null }
}

interface AdvertisedTimeline {
	first: number
	timescale: number
	t0: number
	d: number
	head: number
}

/** The advertised timeline's numbers; null when one is missing or not positive. */
function readTimeline(template: TXmlNode, timeline: TXmlNode): AdvertisedTimeline | null {
	const elements = filterChildren(timeline, 'S')
	const first = Number(template.attributes.startNumber)
	const timescale = Number(template.attributes.timescale ?? 1)
	const t0 = Number(elements[0]?.attributes.t)
	const d = Number(elements[0]?.attributes.d)

	// `first > 0` also covers a stream that just started: there is nothing before sq 0 to prepend.
	if (![first, timescale, t0, d].every((n) => Number.isFinite(n) && n > 0)) {
		return null
	}

	let count = 0

	for (const s of elements) {
		count += 1 + Math.max(0, Number(s.attributes.r ?? 0))
	}

	return { first, timescale, t0, d, head: first + count - 1 }
}

/**
 * Extends a live DASH SegmentTimeline to cover the DVR window. Modifies `mpdXml` in place. Safe to
 * call on every manifest update: each fresh fetch has an unextended timeline.
 *
 * No-ops when the manifest isn't a dynamic one with a plain `SegmentTemplate` timeline, when the
 * advertised window already covers `windowSecs`, or when the stream is too young to prepend to.
 */
export function extendLiveDvrTimeline(mpdXml: TXmlNode, opts: LiveDvrOpts): void {
	if (mpdXml.attributes.type !== 'dynamic') {
		return
	}

	const period = findChild(mpdXml, 'Period')
	const template = period && findChild(period, 'SegmentTemplate')
	const segmentTimeline = template && findChild(template, 'SegmentTimeline')
	const timeline = template && segmentTimeline && readTimeline(template, segmentTimeline)

	if (!period || !template || !segmentTimeline || !timeline) {
		return
	}

	const { first, timescale, t0, d, head } = timeline
	// The window's first segment, bounded by the broadcast start (sq 0) and by time 0.
	const windowSegs = Math.floor((opts.windowSecs * timescale) / d)

	/*
	 * Segment times are relative to the Period (`t - presentationTimeOffset`) and Shaka drops what falls
	 * before the Period start. A long-running stream's Period starts at the first advertised segment, so
	 * the whole prefix would be dropped: move the offset and the Period start back together (the
	 * segments' absolute presentation times don't change), as far as the Period start allows.
	 *
	 * The move is the whole window (at most the Period start), not what this prefix needs. Every refresh
	 * then writes the same values, which Shaka needs: it appends a refresh's segments Period-relative, and
	 * YouTube keeps the offset and the Period start constant across refreshes. An offset that slid with
	 * each prefix made every new segment look old and froze the live edge (seen 2026-10-08, playback
	 * stalled until a seek). DASH wants a non-negative offset.
	 */
	const offset = Number(template.attributes.presentationTimeOffset ?? 0)
	const periodStart = parseDuration(period.attributes.start)
	const room = periodStart === null ? 0 : Math.floor(periodStart * timescale)
	const shift = Math.min(room, offset, opts.windowSecs * timescale)

	const added = Math.min(
		first - Math.max(0, head - windowSegs),
		Math.floor(t0 / d),
		first,
		Math.floor((t0 - offset + shift) / d),
	)

	// Not finite when the offset isn't a number: leave such a manifest alone.
	if (!Number.isFinite(added) || added < 1) {
		return
	}

	if (shift > 0 && periodStart !== null) {
		template.attributes.presentationTimeOffset = String(offset - shift)
		period.attributes.start = `PT${(periodStart - shift / timescale).toFixed(3)}S`
	}

	template.attributes.startNumber = String(first - added)

	const prefix = makeNode('S', { t: String(t0 - added * d), d: String(d), r: String(added - 1) })

	segmentTimeline.children = [prefix, ...segmentTimeline.children]
}

/** `PT793248.933S` to seconds. YouTube writes Period starts in seconds only. */
function parseDuration(value: string | undefined): number | null {
	const seconds = value?.match(/^PT(?<seconds>[\d.]+)S$/u)?.groups?.seconds

	return seconds === undefined ? null : Number(seconds)
}
