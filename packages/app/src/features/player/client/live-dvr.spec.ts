import { describe, expect, it } from 'bun:test'

import { extendLiveDvrTimeline, type LiveDvrOpts, type TXmlNode } from './live-dvr'

function node(
	tagName: string,
	attributes: Record<string, string> = {},
	children: TXmlNode[] = [],
): TXmlNode {
	return { tagName, attributes, children, parent: null }
}

/** A minimal MPD like YouTube's live one: `count` segments of `d` ms from sequence `first`, starting at `t0`. */
// oxlint-disable-next-line eslint/max-params
function buildMpd(
	first: number,
	count: number,
	t0: number,
	d: number,
	type: 'dynamic' | 'static' = 'dynamic',
	{ periodStart, offset }: { periodStart?: string; offset?: number } = {},
): TXmlNode {
	const sElem = node('S', { t: String(t0), d: String(d), r: String(count - 1) })
	const segTimeline = node('SegmentTimeline', {}, [sElem])

	const segTpl = node(
		'SegmentTemplate',
		{
			startNumber: String(first),
			timescale: '1000',
			media: 'sq/$Number$',
			// oxlint-disable-next-line anti-slop/no-conditional-empty-object-spread
			...(offset === undefined ? {} : { presentationTimeOffset: String(offset) }),
		},
		[segTimeline],
	)

	const period = node('Period', periodStart === undefined ? {} : { start: periodStart }, [segTpl])

	return node('MPD', { type }, [period])
}

const WINDOW: LiveDvrOpts = { windowSecs: 43_200 }

// oxlint-disable-next-line eslint/func-style
const template = (mpd: TXmlNode) => mpd.children[0].children[0]

// oxlint-disable-next-line eslint/func-style
const timeline = (mpd: TXmlNode) => template(mpd).children[0]

describe('extendLiveDvrTimeline', () => {
	it('no-ops on a static manifest', () => {
		const mpd = buildMpd(1000, 3, 5_000_000, 5000, 'static')
		extendLiveDvrTimeline(mpd, WINDOW)
		expect(template(mpd).attributes.startNumber).toBe('1000')
		expect(timeline(mpd).children.length).toBe(1)
	})

	it('no-ops when the stream just started', () => {
		const mpd = buildMpd(0, 3, 0, 5000)
		extendLiveDvrTimeline(mpd, WINDOW)
		expect(template(mpd).attributes.startNumber).toBe('0')
		expect(timeline(mpd).children.length).toBe(1)
	})

	it('extends 5 s segments back the full window, ending exactly at the advertised start', () => {
		// 3 segments advertised from sq 100000 (a stream well over 12 h old).
		const first = 100_000,
			t0 = 100_000 * 5000

		const mpd = buildMpd(first, 3, t0, 5000)
		extendLiveDvrTimeline(mpd, WINDOW)

		// `head = 100002`, 43200 s / 5 s = 8640 segments back.
		const start = 100_002 - 8640
		expect(template(mpd).attributes.startNumber).toBe(String(start))
		const [prefix, original] = timeline(mpd).children
		expect(prefix.attributes.d).toBe('5000')
		expect(prefix.attributes.r).toBe(String(first - start - 1))
		// The prefix ends where the advertised timeline starts.
		const end = Number(prefix.attributes.t) + (Number(prefix.attributes.r) + 1) * 5000
		expect(end).toBe(t0)
		expect(original.attributes.t).toBe(String(t0))
	})

	it('extends 2 s segments with the same rule', () => {
		const first = 50_000,
			t0 = 50_000 * 2000

		const mpd = buildMpd(first, 3, t0, 2000)
		extendLiveDvrTimeline(mpd, WINDOW)
		expect(template(mpd).attributes.startNumber).toBe(String(50_002 - 21_600))
	})

	it('stops at the broadcast start for a short stream', () => {
		// 30 min old: sq 360 on 5 s segments.
		const mpd = buildMpd(360, 3, 360 * 5000, 5000)
		extendLiveDvrTimeline(mpd, WINDOW)
		expect(template(mpd).attributes.startNumber).toBe('0')
		// oxlint-disable-next-line eslint/prefer-destructuring
		const prefix = timeline(mpd).children[0]
		expect(prefix.attributes.t).toBe('0')
		expect(prefix.attributes.r).toBe('359')
	})

	it('no-ops when the advertised window already covers the request', () => {
		const mpd = buildMpd(1000, 3, 5_000_000, 5000)
		extendLiveDvrTimeline(mpd, { windowSecs: 10 })
		expect(template(mpd).attributes.startNumber).toBe('1000')
		expect(timeline(mpd).children.length).toBe(1)
	})

	it('moves the offset and Period start back together with the prefix', () => {
		// Segments start at 5000 s, the Period at 1000 s, the offset equals the first segment's time.
		const mpd = buildMpd(1000, 3, 5_000_000, 5000, 'dynamic', {
			periodStart: 'PT1000S',
			offset: 5_000_000,
		})

		extendLiveDvrTimeline(mpd, WINDOW)
		// The Period start allows 1000 s back: 200 segments.
		expect(template(mpd).attributes.startNumber).toBe('800')
		expect(timeline(mpd).children[0].attributes.t).toBe('4000000')
		expect(timeline(mpd).children[0].attributes.r).toBe('199')
		expect(template(mpd).attributes.presentationTimeOffset).toBe('4000000')
		expect(mpd.children[0].attributes.start).toBe('PT0.000S')
	})

	it('limits the extension to the room the Period start leaves', () => {
		// Only 100 s before the Period start: 20 segments, though the window and sq 0 allow more.
		const mpd = buildMpd(1000, 3, 5_000_000, 5000, 'dynamic', {
			periodStart: 'PT100S',
			offset: 5_000_000,
		})

		extendLiveDvrTimeline(mpd, WINDOW)
		expect(template(mpd).attributes.startNumber).toBe('980')
		expect(timeline(mpd).children[0].attributes.r).toBe('19')
		expect(template(mpd).attributes.presentationTimeOffset).toBe('4900000')
		expect(mpd.children[0].attributes.start).toBe('PT0.000S')
	})

	it('no-ops when the offset leaves no room before the Period start', () => {
		const mpd = buildMpd(1000, 3, 5_000_000, 5000, 'dynamic', {
			periodStart: 'PT0S',
			offset: 5_000_000,
		})

		extendLiveDvrTimeline(mpd, WINDOW)
		expect(template(mpd).attributes.startNumber).toBe('1000')
		expect(template(mpd).attributes.presentationTimeOffset).toBe('5000000')
		expect(timeline(mpd).children.length).toBe(1)
	})
})
