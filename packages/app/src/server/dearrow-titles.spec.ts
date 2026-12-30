import { afterEach, beforeEach, describe, expect, it, mock, setSystemTime, spyOn } from 'bun:test'
import { setImmediate } from 'node:timers/promises'

import { feedCardFactory } from '#tests/factories/feed-card'
import { playlistVideoRowFactory } from '#tests/factories/playlist-video'
import { userFactory } from '#tests/factories/user'

import { withDeArrowRowTitles, withDeArrowTitles } from './dearrow-titles'

const BASE = 'https://dearrow-titles.example.test'

/** Hashes to `5f6b…`. */
const FAST = 'dQw4w9WgXcQ'

/** Hashes to `88cf…`. */
const SLOW = 'video000001'

const cards = [
	feedCardFactory.build({ id: FAST, title: 'YOU WONT BELIEVE THIS' }),
	feedCardFactory.build({ id: SLOW, title: 'I TRIED IT' }),
]

const answer = Object.fromEntries(
	[
		[FAST, 'A music video'],
		[SLOW, 'A review'],
	].map(([id, title]) => [
		id,
		{ titles: [{ title, votes: 1, locked: false, original: false }], thumbnails: [] },
	]),
)

/** Holds back the answer for `SLOW` until it settles. */
let slowReply: Promise<true>

let requests = 0

/** A year ahead of `dearrow.spec.ts`, whose last outage would still pause the lookups. */
let now = Date.now() + 365 * 24 * 60 * 60_000

function viewer(dearrowTitles: boolean) {
	const user = userFactory.build()

	return { ...user, preferences: { ...user.preferences, dearrowTitles } }
}

async function titles(...args: Parameters<typeof withDeArrowTitles>) {
	const shown = await withDeArrowTitles(...args)

	return shown.map(({ title, originalTitle }) => [title, originalTitle])
}

describe('DeArrow titles on cards', () => {
	beforeEach(() => {
		// Every test starts past the previous one's cache.
		now += 24 * 60 * 60_000
		setSystemTime(now)
		requests = 0
		slowReply = Promise.resolve(true)

		spyOn(globalThis, 'fetch').mockImplementation(
			Object.assign(
				async (input: string | URL | Request) => {
					requests += 1

					if (new Request(input).url.endsWith('/88cf')) {
						await slowReply
					}

					return Response.json(answer)
				},
				{ preconnect: fetch.preconnect },
			),
		)
	})

	afterEach(() => {
		setSystemTime()
		mock.restore()
	})

	it('replaces titles on copies, for an anonymous viewer too', async () => {
		const cached = structuredClone(cards)

		expect(await titles(null, cached, { baseUrl: BASE })).toEqual([
			['A music video', 'YOU WONT BELIEVE THIS'],
			['A review', 'I TRIED IT'],
		])
		expect(cached).toEqual(cards)
	})

	it('asks nothing and changes nothing with titles off, for the viewer or the instance', async () => {
		expect(await withDeArrowTitles(viewer(false), cards, { baseUrl: BASE })).toEqual(cards)
		expect(await withDeArrowTitles(viewer(true), cards, { baseUrl: '' })).toEqual(cards)
		expect(requests).toBe(0)

		expect(await titles(viewer(true), cards, { baseUrl: BASE })).toContainEqual([
			'A review',
			'I TRIED IT',
		])
	})

	it('keeps the original title of a card that misses the budget, and has the voted one next time', async () => {
		const slow = Promise.withResolvers<true>()

		slowReply = slow.promise

		expect(await titles(null, cards, { baseUrl: BASE })).toEqual([
			['A music video', 'YOU WONT BELIEVE THIS'],
			['I TRIED IT', undefined],
		])

		slow.resolve(true)
		await setImmediate()

		expect(await titles(null, cards, { baseUrl: BASE })).toContainEqual([
			'A review',
			'I TRIED IT',
		])
		expect(requests).toBe(2)
	})

	it('waits past the budget of a list for a caller with a deadline of its own', async () => {
		const slow = Promise.withResolvers<true>()

		slowReply = slow.promise

		setTimeout(slow.resolve, 400, true)

		expect(await titles(null, cards, { baseUrl: BASE, budgetMs: null })).toContainEqual([
			'A review',
			'I TRIED IT',
		])
	})

	it('replaces the titles of playlist rows, except of a row that has none to show', async () => {
		const rows = [
			playlistVideoRowFactory.build({ videoId: FAST, title: 'YOU WONT BELIEVE THIS' }),
			playlistVideoRowFactory.build({ videoId: SLOW, title: null }),
		]

		expect(await withDeArrowRowTitles(null, rows, BASE)).toEqual([
			{ ...rows[0], title: 'A music video', originalTitle: 'YOU WONT BELIEVE THIS' },
			rows[1],
		])
		expect(requests).toBe(1)
	})
})
