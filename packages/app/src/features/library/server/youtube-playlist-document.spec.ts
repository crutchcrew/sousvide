import { describe, expect, it, mock } from 'bun:test'

import { type } from 'arktype'
import { Parser, Utils, YTNodes, type YT } from 'youtubei.js'

import { cursorKind, encodeCursor } from '#/server/cursor'
import { youtubePlaylistFactory } from '#tests/factories/playlist'
import { playlistVideoRawFactory } from '#tests/factories/playlist-video'
import courseLockups from '#tests/fixtures/youtube-course-lockups.json'
import { rejection } from '#tests/helpers/refusal'

import { PlaylistNotFoundError } from './youtube-playlist'
import { getYoutubePlaylistDocument, getYoutubePlaylistPage } from './youtube-playlist-document'

/** A cursor the library playlist loader would hand out. */
const foreignCursor = encodeCursor(
	cursorKind('playlist-entries:alicemixes', type({ rank: 'string' })),
	{ rank: 'a1' },
)

const otherPlaylistCursor = encodeCursor(
	cursorKind('playlist-youtube:PLother', type({ offset: 'number' })),
	{ offset: 100 },
)

function chunk(
	from: number,
	size: number,
	{ next, totalItems = 250 }: { next?: YT.Playlist; totalItems?: number } = {},
) {
	const items = Array.from({ length: size }, (_, offset) =>
		Parser.parseItem(
			playlistVideoRawFactory
				.transient({
					videoId: `v${`${from + offset}`.padStart(10, '0')}`,
					position: from + offset + 1,
					channelId: 'UCsynthetic123456789012',
				})
				.build(),
		),
	)

	return youtubePlaylistFactory
		.transient({
			title: 'Mix tape',
			author: 'Chef',
			authorId: 'UCsynthetic123456789012',
			description: 'See https://example.com',
			views: '1,234 views',
			lastUpdated: 'Last updated on Jan 5, 2026',
			totalItems,
			items,
			next,
		})
		.build()
}

function source(totalItems = 250) {
	const third = chunk(200, 50, { totalItems })
	const second = chunk(100, 100, { next: third, totalItems })
	const first = chunk(0, 100, { next: second, totalItems })

	const nexts = new Map([
		[first, second],
		[second, third],
	])

	// oxlint-disable-next-line typescript/promise-function-async -- Injected loader stand-in.
	const fetchPlaylist = mock(() => Promise.resolve(first))

	// oxlint-disable-next-line typescript/promise-function-async -- Injected loader stand-in.
	const fetchNext = mock((playlist: YT.Playlist) => Promise.resolve(nexts.get(playlist) ?? third))

	return { fetchPlaylist, fetchNext }
}

/** A playlist of `chunkCount` full chunks, each one a continuation of the next. */
function longSource(chunkCount: number) {
	const playlists: YT.Playlist[] = []

	for (let chunkIndex = chunkCount - 1; chunkIndex >= 0; chunkIndex -= 1) {
		playlists[chunkIndex] = chunk(chunkIndex * 100, 100, {
			next: playlists[chunkIndex + 1],
			totalItems: chunkCount * 100,
		})
	}

	const nexts = new Map(
		playlists.map(
			(playlist, chunkIndex) => [playlist, playlists[chunkIndex + 1] ?? playlist] as const,
		),
	)

	// oxlint-disable-next-line typescript/promise-function-async -- Injected loader stand-in.
	const fetchPlaylist = mock(() => Promise.resolve(playlists[0]))

	// oxlint-disable-next-line typescript/promise-function-async -- Injected loader stand-in.
	const fetchNext = mock((playlist: YT.Playlist) =>
		Promise.resolve(nexts.get(playlist) ?? playlist),
	)

	return { fetchPlaylist, fetchNext }
}

function indexes(document: { videos: { index: number }[] }) {
	return document.videos.map((video) => video.index)
}

describe('youtube-playlist-document', () => {
	it('names the channel of each video of a course, not its view count', async () => {
		const items = Object.values(courseLockups).map((lockup) => Parser.parseItem(lockup))
		const playlist = youtubePlaylistFactory.transient({ title: 'A course', items }).build()

		const { videos } = await getYoutubePlaylistPage('PLcourse', undefined, {
			fetchPlaylist: async () => playlist,
		})

		expect(videos.map(({ channel, views }) => [channel.displayName, views])).toEqual([
			['Example University', 669_000],
			['Example Academy', 131_000],
			['Example Code', 1_600_000],
		])
	})

	it('serves 200 videos per request, walks continuations and reuses cached chunks', async () => {
		const calls = source()
		const options = { fetchPlaylist: calls.fetchPlaylist, fetchNext: calls.fetchNext }
		const firstPage = await getYoutubePlaylistDocument('PLwindow', options)

		expect(firstPage).toMatchObject({
			id: 'PLwindow',
			title: 'Mix tape',
			author: 'Chef',
			authorId: 'UCsynthetic123456789012',
			description: 'See https://example.com',
			videoCount: 250,
			viewCount: 1234,
			updated: Date.UTC(2026, 0, 5) / 1000,
		})
		expect(firstPage.descriptionHtml).toContain('<a href="https://example.com"')
		expect(indexes(firstPage)).toEqual(Array.from({ length: 200 }, (_, index) => index))

		const secondPage = await getYoutubePlaylistDocument('PLwindow', { ...options, offset: 100 })

		expect(indexes(secondPage)).toEqual(Array.from({ length: 200 }, (_, index) => index + 50))
		expect([calls.fetchPlaylist.mock.calls.length, calls.fetchNext.mock.calls.length]).toEqual([
			1, 2,
		])

		await getYoutubePlaylistDocument('PLwindow', { ...options, offset: 100 })

		expect(calls.fetchNext.mock.calls.length).toBe(2)
	})

	it('starts at a continuation video, and is empty past the end', async () => {
		const calls = source()
		const options = { fetchPlaylist: calls.fetchPlaylist, fetchNext: calls.fetchNext }

		const fromVideo = await getYoutubePlaylistDocument('PLcontinue', {
			...options,
			continuation: 'v0000000120',
		})

		const pastEnd = await getYoutubePlaylistDocument('PLcontinue', { ...options, offset: 250 })

		expect(indexes(fromVideo)[0]).toBe(70)
		expect(pastEnd.videos).toEqual([])
	})

	it('maps a missing playlist to PlaylistNotFoundError', async () => {
		const alert = new YTNodes.Alert({ type: 'ERROR', text: { runs: [{ text: 'gone' }] } })

		expect(
			await getYoutubePlaylistDocument('PLgone', {
				fetchPlaylist: () => {
					throw new Utils.InnertubeError('gone', alert)
				},
			}).catch((error) => error),
		).toBeInstanceOf(PlaylistNotFoundError)
	})

	it('gives up on a continuation id that is not within 10 chunks and serves from offset 0', async () => {
		const calls = longSource(30)

		const document = await getYoutubePlaylistDocument('PLmissing', {
			fetchPlaylist: calls.fetchPlaylist,
			fetchNext: calls.fetchNext,
			continuation: 'vmissing000',
		})

		expect(indexes(document)[0]).toBe(0)
		expect([calls.fetchPlaylist.mock.calls.length, calls.fetchNext.mock.calls.length]).toEqual([
			1, 9,
		])
	})

	it('treats a missing total as unknown and serves page 1 from the chunk walk', async () => {
		const calls = source(0)

		const document = await getYoutubePlaylistDocument('PLnototal', {
			fetchPlaylist: calls.fetchPlaylist,
			fetchNext: calls.fetchNext,
		})

		expect(document.videoCount).toBe(0)
		expect(indexes(document)).toEqual(Array.from({ length: 200 }, (_, index) => index))
	})

	describe('getYoutubePlaylistPage', () => {
		it('pages 100 videos at a time with nextCursor, which is null on the last page', async () => {
			const calls = source()
			const options = { fetchPlaylist: calls.fetchPlaylist, fetchNext: calls.fetchNext }
			const first = await getYoutubePlaylistPage('PLpaged', undefined, options)
			const second = await getYoutubePlaylistPage('PLpaged', first.nextCursor ?? '', options)
			const third = await getYoutubePlaylistPage('PLpaged', second.nextCursor ?? '', options)

			expect([indexes(first), indexes(second), indexes(third), third.nextCursor]).toEqual([
				Array.from({ length: 100 }, (_, index) => index),
				Array.from({ length: 100 }, (_, index) => index + 100),
				Array.from({ length: 50 }, (_, index) => index + 200),
				null,
			])
		})

		it('answers null when the playlist ends exactly at the page', async () => {
			const calls = longSource(2)
			const options = { fetchPlaylist: calls.fetchPlaylist, fetchNext: calls.fetchNext }
			const first = await getYoutubePlaylistPage('PLexact', undefined, options)
			const second = await getYoutubePlaylistPage('PLexact', first.nextCursor ?? '', options)

			expect([indexes(second).length, second.nextCursor]).toEqual([100, null])
		})

		it.each([
			['text that is not a cursor', 'abc'],
			["another list's cursor", foreignCursor],
			["another YouTube playlist's cursor", otherPlaylistCursor],
		])('answers 400 INVALID_CURSOR for %s', async (_, cursor) => {
			const calls = source()

			expect(
				await rejection(
					getYoutubePlaylistPage('PLbadcursor', cursor, {
						fetchPlaylist: calls.fetchPlaylist,
						fetchNext: calls.fetchNext,
					}),
				),
			).toEqual({ status: 400, code: 'INVALID_CURSOR' })
		})
	})
})
