/** The `query` filter of `listPlaylistEntries`; `playlist-entries.paging.spec.ts` covers the cursor. */

import { beforeAll, describe, expect, it } from 'bun:test'

import { channelFactory } from '#tests/factories/channel'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { listPlaylistEntries } from './playlist-entries'

const { db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

/** Oldest first: the last row is the newest and tops the playlist. */
const watched = [
	{ title: 'Pasta carbonara', channel: 'Chef Anna' },
	{ title: 'Sourdough bread', channel: "Bob's Kitchen" },
	{ title: 'Pasta e fagioli', channel: "Bob's Kitchen" },
	{ title: 'Garden tour', channel: 'Chef Anna' },
	{ title: 'Quick PASTA salad', channel: "Bob's Kitchen" },
	{ title: '100% juice', channel: 'Chef Anna' },
	{ title: 'Pasta dough', channel: 'Chef Anna' },
	{ title: '1000 ways', channel: 'Chef Anna' },
	{ title: 'snake_case tips', channel: "Bob's Kitchen" },
	{ title: 'snakeXcase tips', channel: "Bob's Kitchen" },
	{ title: 'Rye bread', channel: "Bob's Kitchen" },
	{ title: 'Pasta sauce', channel: "Bob's Kitchen" },
]

function titles(query: string, options: { limit?: number; cursor?: string } = {}) {
	const { entries, nextCursor } = listPlaylistEntries('alicewatched', { ...options, query }, db)

	return { titles: entries.map((entry) => entry.title), nextCursor }
}

describe('listPlaylistEntries with a query', () => {
	beforeAll(async () => {
		await playlistFactory
			.transient({ db })
			.create({ id: 'alicewatched', userId: aliceRow.id, title: 'Watched' })

		const annaChannel = await channelFactory
			.transient({ db })
			.create({ id: 'UCchefAnnaQueryTest0001', title: 'Chef Anna' })

		const bobChannel = await channelFactory
			.transient({ db })
			.create({ id: 'UCbobsKitchenQueryTest01', title: "Bob's Kitchen" })

		for (const [index, row] of watched.entries()) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Twelve rows; the factory ranks each above the last.
			const video = await videoFactory.transient({ db }).create({
				id: `QUERY${String(index).padStart(6, '0')}`,
				title: row.title,
				channelId: row.channel === 'Chef Anna' ? annaChannel.id : bobChannel.id,
			})

			// oxlint-disable-next-line eslint/no-await-in-loop
			await playlistVideoFactory
				.transient({ db })
				.create({ playlistId: 'alicewatched', videoId: video.id })
		}
	})

	it('matches a word in the video title, newest first', () => {
		expect(titles('bread').titles).toEqual(['Rye bread', 'Sourdough bread'])
	})

	it('matches a word in the channel title', () => {
		expect(titles('anna').titles).toEqual([
			'1000 ways',
			'Pasta dough',
			'100% juice',
			'Garden tour',
			'Pasta carbonara',
		])
	})

	it('requires every word, across the video and channel titles', () => {
		expect([titles('pasta anna').titles, titles('bread anna').titles]).toEqual([
			['Pasta dough', 'Pasta carbonara'],
			[],
		])
	})

	it('ignores case and surrounding whitespace', () => {
		expect(titles('  PaSta \t SALAD ').titles).toEqual(['Quick PASTA salad'])
	})

	it('matches % literally', () => {
		expect([titles('100%').titles, titles('10%0').titles]).toEqual([['100% juice'], []])
	})

	it('matches _ literally', () => {
		expect(titles('snake_case').titles).toEqual(['snake_case tips'])
	})

	it('matches a backslash literally', () => {
		expect(titles('\\').titles).toEqual([])
	})

	it('pages through a filtered result with the cursor', () => {
		const first = titles('pasta', { limit: 2 })
		const second = titles('pasta', { limit: 2, cursor: first.nextCursor ?? undefined })
		const third = titles('pasta', { limit: 2, cursor: second.nextCursor ?? undefined })

		expect([first.titles, second.titles, third.titles, third.nextCursor]).toEqual([
			['Pasta sauce', 'Pasta dough'],
			['Quick PASTA salad', 'Pasta e fagioli'],
			['Pasta carbonara'],
			null,
		])
	})

	it('lists the same rows for an empty or blank query as for no query', () => {
		const plain = listPlaylistEntries('alicewatched', {}, db)

		expect([
			listPlaylistEntries('alicewatched', { query: '' }, db),
			listPlaylistEntries('alicewatched', { query: ' \n ' }, db),
			plain.entries.length,
		]).toEqual([plain, plain, watched.length])
	})
})
