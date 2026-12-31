import { describe, expect, it } from 'bun:test'

import {
	AISLIST_CSV_URL,
	type AislistLoad,
	bundledAislist,
	CHANNEL_ID_PATTERN,
	loadAislist,
	MIN_CHANNELS,
	parseCsv,
	readChannels,
	toCsv,
} from './index'

const aliceId = 'UCh3wf1D_kJSi8uMb4YAlZHA'

const bobId = 'UClFs_Sr0QMSThLaLWx7OJ9g'

const fullList = toCsv(
	Array.from({ length: MIN_CHANNELS }, (_, index) => ({
		handle: `@channel${index}`,
		channelId: `UC${`${index}`.padStart(22, '0')}`,
	})),
)

function respondWith(body: string, status = 200) {
	const requested: string[] = []

	async function fetchList(url: string): Promise<Response> {
		requested.push(url)

		return new Response(await Promise.resolve(body), { status })
	}

	return { fetch: fetchList, requested }
}

// The message a load rejects with, or null when it resolves
async function failureOf(load: Promise<AislistLoad>): Promise<string | null> {
	try {
		await load
	} catch (error) {
		return error instanceof Error ? error.message : 'rejected with a non-Error value'
	}

	return null
}

describe('aislist', () => {
	describe('CHANNEL_ID_PATTERN', () => {
		it('accepts a channel id and rejects other strings', () => {
			const ids = [aliceId, '@alice', 'UCshort', `${aliceId}x`]

			expect(ids.map((id) => CHANNEL_ID_PATTERN.test(id))).toEqual([true, false, false, false])
		})
	})

	describe('parseCsv', () => {
		it('reads resolved and unresolved rows and skips the header', () => {
			expect(parseCsv(`handle,channelId\n@alice,${aliceId}\n@bob,\n`)).toEqual([
				{ handle: '@alice', channelId: aliceId },
				{ handle: '@bob', channelId: null },
			])
		})

		it('skips malformed rows', () => {
			const text = ['@a,b,c', 'lonely', ',', `,${aliceId}`, '@bad,UCnope', `@ok,${bobId}`].join(
				'\n',
			)

			expect(parseCsv(text)).toEqual([{ handle: '@ok', channelId: bobId }])
		})
	})

	describe('toCsv', () => {
		it('round-trips through parseCsv', () => {
			const rows = [
				{ handle: '@alice', channelId: aliceId },
				{ handle: '@bob', channelId: null },
			]

			expect(toCsv(rows)).toBe(`handle,channelId\n@alice,${aliceId}\n@bob,\n`)
			expect(parseCsv(toCsv(rows))).toEqual(rows)
		})
	})

	describe('readChannels', () => {
		it('keeps resolved channels and the first handle of a repeated one', () => {
			const csv = `handle,channelId\n@alice,${aliceId}\n@bob,\n@alias,${aliceId}\n`

			expect(readChannels(csv)).toEqual(new Map([[aliceId, '@alice']]))
		})

		it('reads the JSON list without handles and skips entries that are not channel ids', () => {
			const json = JSON.stringify({ count: 3, channelIds: [aliceId, bobId, 'UCnope'] })

			expect(readChannels(json)).toEqual(
				new Map([
					[aliceId, null],
					[bobId, null],
				]),
			)
		})

		it('throws on JSON without a list of channel ids', () => {
			expect(() => readChannels('{"message":"Not found"}')).toThrow('channelIds')
		})
	})

	describe('bundledAislist', () => {
		it('holds a usable list', () => {
			expect(bundledAislist().size).toBeGreaterThanOrEqual(MIN_CHANNELS)
		})
	})

	describe('loadAislist', () => {
		it('downloads the committed list by default', async () => {
			const stub = respondWith(fullList)
			const load = await loadAislist({ fetch: stub.fetch })

			expect(load.source).toBe('download')
			expect(load.channels.size).toBe(MIN_CHANNELS)
			expect(stub.requested).toEqual([AISLIST_CSV_URL])
		})

		it('downloads the JSON list from the given url', async () => {
			const url = 'https://lists.example/blocklist.json'
			const channelIds = [...readChannels(fullList).keys()]
			const stub = respondWith(JSON.stringify({ channelIds }))
			const load = await loadAislist({ url, fetch: stub.fetch })

			expect(load.source).toBe('download')
			expect([...load.channels.keys()]).toEqual(channelIds)
			expect(stub.requested).toEqual([url])
		})

		it('throws on a failed download without a fallback', async () => {
			const failing = respondWith('', 503)
			const failure = await failureOf(loadAislist({ fetch: failing.fetch }))

			expect(failure).toBe('AiSList 503')
		})

		it('throws on a list that is too short', async () => {
			const short = respondWith(`handle,channelId\n@alice,${aliceId}\n`)
			const failure = await failureOf(loadAislist({ fetch: short.fetch }))

			expect(failure).toBe('AiSList of 1 channels is too short')
		})

		it('falls back to the bundled list when asked', async () => {
			const load = await loadAislist({ fetch: respondWith('', 503).fetch, fallback: true })

			expect(load).toMatchObject({ source: 'bundled', failure: new Error('AiSList 503') })
			expect(load.channels).toEqual(bundledAislist())
		})
	})
})
