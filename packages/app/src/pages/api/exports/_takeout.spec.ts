import { afterAll, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { parseCsvTable } from '#/features/import/server/csv'
import { parseUpload } from '#/features/import/server/file'
import type { JsonValue } from '#/lib/json'
import { db } from '#/server/db'
import { systemPlaylistId } from '#/server/db/schema/library'
import { channelFactory } from '#tests/factories/channel'
import { playlistFactory } from '#tests/factories/playlist'
import { subscriptionFactory } from '#tests/factories/subscription'

import { ask, confirm, events, newUser } from '../imports/_fixtures'
import * as warm from '../imports/_warm'
import { newChannelId, seedAwkward, TITLES } from './_awkward-library'
import { download, downloadFiles } from './_download'
import { fill, stored } from './_fixtures'

const ROOT = 'Takeout/YouTube and YouTube Music'

const SUBSCRIPTIONS = `${ROOT}/subscriptions/subscriptions.csv`

const INDEX = `${ROOT}/playlists/playlists.csv`

const HISTORY = `${ROOT}/history/watch-history.json`

/** Takeout's dates have no milliseconds. */
function wholeSeconds<T extends { addedAt: Date }>(videos: T[]): T[] {
	return videos.map((video) => ({
		...video,
		addedAt: new Date(Math.floor(video.addedAt.getTime() / 1000) * 1000),
	}))
}

describe('GET /api/exports/takeout', () => {
	let warming: Mock<typeof warm.warmAfterImport>

	beforeAll(() => {
		/* Warming fetches from YouTube; none of these tests is about that. */
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
	})

	afterAll(() => {
		warming.mockRestore()
	})

	it('is read by our own import with every title, channel and time a Takeout holds', async () => {
		const user = await newUser()
		const { channel, known, unknown, orphan } = await seedAwkward(user.id)
		const response = await download(user, 'takeout')

		const parsed = await parseUpload(await response.blob())

		const own = [
			{ videoId: known.id, addedAt: 1_700_000_002_000 },
			{ videoId: unknown.id, addedAt: 1_700_000_001_000 },
		]

		expect(parsed).toEqual({
			format: 'Google Takeout',
			errors: [],
			subscriptions: { items: [{ channelId: channel.id, title: channel.title }], skipped: 0 },
			playlists: {
				items: [
					{
						title: 'Watch later',
						kind: 'watch_later',
						videos: [{ videoId: orphan.id, addedAt: 1_700_000_003_000 }],
					},
					{
						title: 'Liked videos',
						kind: 'liked',
						videos: [{ videoId: known.id, addedAt: 1_700_000_004_000 }],
					},
					// A title is a file name here, so it loses what a file name can't have.
					...[
						'Soups, stews & “more”',
						'Say _cheese_, please',
						'Line one_line two',
						'Рецепты 🍲',
						'AC_DC',
						'AC_DC (2)',
						'_hidden',
						'Mix',
						'Mix (2)',
						'Favorites',
						'Favorites (2)',
						// Not the built-in lists, which an importer knows by name in any case.
						'Watch Later (2)',
						'liked videos (2)',
					].map((title) => ({ title, kind: null, videos: own })),
					{ title: 'Empty', kind: null, videos: [] },
				],
				skipped: 0,
			},
			history: {
				items: [
					{
						videoId: unknown.id,
						watchedAt: 1_700_000_007_000,
						title: null,
						channelId: null,
						channelTitle: null,
					},
					{
						videoId: known.id,
						watchedAt: 1_700_000_006_789,
						title: known.title,
						channelId: channel.id,
						channelTitle: channel.title,
					},
					{
						videoId: orphan.id,
						watchedAt: 1_700_000_005_000,
						title: orphan.title,
						channelId: null,
						channelTitle: null,
					},
				],
				skipped: 0,
			},
		})
	})

	it('restores the same library in another account, and changes nothing the second time', async () => {
		const [owner, other] = await Promise.all([newUser(), newUser()])
		await seedAwkward(owner.id)
		const response = await download(owner, 'takeout')
		const body = await response.blob()
		const types = 'subscriptions,playlists,history'

		await events(await confirm({ body, user: other, types }))
		const before = stored(owner.id)
		const restored = stored(other.id)

		expect(restored.subscriptions.map(({ id }) => id)).toEqual(
			before.subscriptions.map(({ id }) => id),
		)
		expect(restored.watchLater).toEqual(before.watchLater)
		expect(restored.liked).toEqual(before.liked)
		expect(restored.history).toEqual(
			before.history.map((watch) => ({ ...watch, progress: null, progressAt: null })),
		)
		expect(restored.playlists).toHaveLength(TITLES.length + 1)

		const byTitle = new Map(restored.playlists.map((playlist) => [playlist.title, playlist]))
		const [soups] = before.playlists

		for (const title of [TITLES[0], 'AC_DC', 'AC_DC (2)', 'Watch Later (2)']) {
			expect(byTitle.get(title)?.videos).toEqual(wholeSeconds(soups.videos))
		}

		expect(byTitle.get('Empty')?.videos).toEqual([])

		const [second] = await events(await confirm({ body, user: other, types }))

		expect(second).toMatchObject({ type: 'result', result: { added: 0, skipped: 0 } })
		expect(stored(other.id)).toEqual(restored)
	})

	it('has the paths and headers of a real Takeout', async () => {
		const user = await newUser()

		const channel = await channelFactory
			.transient({ db })
			.create({ id: newChannelId(), title: 'Kitchen, "live"' })

		await subscriptionFactory.transient({ db }).create({ userId: user.id, channelId: channel.id })

		const playlist = await playlistFactory.transient({ db }).create({
			id: crypto.randomUUID(),
			userId: user.id,
			title: 'Say "cheese", please',
			description: 'One\ntwo',
			privacy: 'unlisted',
			createdAt: new Date('2026-01-02T03:04:05.678Z'),
			updatedAt: new Date('2026-02-03T04:05:06Z'),
		})

		const at = Date.parse('2026-07-19T22:26:47.123Z')
		fill(playlist.id, [{ id: 'takeoutvidA', at }])
		// Creating an entry updates the playlist.
		const [{ updatedAt }] = stored(user.id).playlists
		const updated = `${updatedAt.toISOString().slice(0, 19)}+00:00`

		const files = await downloadFiles(user, 'takeout')

		expect(files).toEqual({
			[SUBSCRIPTIONS]: `Channel Id,Channel Url,Channel Title\n${channel.id},http://www.youtube.com/channel/${channel.id},"Kitchen, ""live"""\n`,
			[`${ROOT}/playlists/Watch later-videos.csv`]: 'Video ID,Playlist Video Creation Timestamp\n',
			[`${ROOT}/playlists/Liked videos-videos.csv`]: 'Video ID,Playlist Video Creation Timestamp\n',
			[`${ROOT}/playlists/Say _cheese_, please-videos.csv`]:
				'Video ID,Playlist Video Creation Timestamp\ntakeoutvidA,2026-07-19T22:26:47+00:00\n',
			[INDEX]: `Playlist ID,Add new videos to top,Playlist Description (Original),Playlist Title (Original),Playlist Title (Original) Language,Playlist Create Timestamp,Playlist Update Timestamp,Playlist Video Order,Playlist Visibility\n,True,"One\ntwo","Say ""cheese"", please",,2026-01-02T03:04:05+00:00,${updated},Manual,Unlisted\n`,
			[HISTORY]: '[]',
		})
	})

	it('lists every playlist in the index with its own title and visibility', async () => {
		const user = await newUser()
		await seedAwkward(user.id)

		const files = await downloadFiles(user, 'takeout', '?types=playlists')
		const { records } = parseCsvTable(files[INDEX] ?? '')

		// `parseCsvTable` trims the cells.
		expect(records.map((row) => row['playlist title (original)'])).toEqual([
			...TITLES.map((title) => title.trim()),
			'Empty',
		])
		expect(records.map((row) => row['playlist visibility'])).toEqual([
			...TITLES.map(() => 'Unlisted'),
			'Private',
		])
		expect(records[0]).toMatchObject({ 'playlist description (original)': 'One, "two"\nthree' })
	})

	it('writes the history newest first, with a URL for an unknown title and no empty channel', async () => {
		const user = await newUser()
		const { channel, known, unknown, orphan } = await seedAwkward(user.id)

		const files = await downloadFiles(user, 'takeout', '?types=history')
		const history: JsonValue = JSON.parse(files[HISTORY] ?? '')

		const common = {
			header: 'YouTube',
			products: ['YouTube'],
			activityControls: ['YouTube watch history'],
		}

		expect(Object.keys(files)).toEqual([HISTORY])
		expect(history).toEqual([
			{
				...common,
				title: `Watched https://www.youtube.com/watch?v=${unknown.id}`,
				titleUrl: `https://www.youtube.com/watch?v=${unknown.id}`,
				time: '2023-11-14T22:13:27.000Z',
			},
			{
				...common,
				title: `Watched ${known.title}`,
				titleUrl: `https://www.youtube.com/watch?v=${known.id}`,
				subtitles: [{ name: channel.title, url: `https://www.youtube.com/channel/${channel.id}` }],
				time: '2023-11-14T22:13:26.789Z',
			},
			{
				...common,
				title: `Watched ${orphan.title}`,
				titleUrl: `https://www.youtube.com/watch?v=${orphan.id}`,
				time: '2023-11-14T22:13:25.000Z',
			},
		])
	})

	it('has only the lists that were chosen, and still keeps “Watch Later” apart from Watch later', async () => {
		const user = await newUser()
		await seedAwkward(user.id)

		const liked = await downloadFiles(user, 'takeout', '?types=liked')
		const response = await download(user, 'takeout', '?types=playlists')
		const own = await parseUpload(await response.blob())

		expect(Object.keys(liked)).toEqual([`${ROOT}/playlists/Liked videos-videos.csv`])
		expect(own.playlists.items.filter(({ kind }) => kind !== null)).toEqual([])
		expect(own.playlists.items).toHaveLength(TITLES.length + 1)
	})

	it('downloads as a dated ZIP, a Takeout for our import also when the library is empty', async () => {
		const user = await newUser()
		const response = await download(user, 'takeout')

		const asked = await ask(await response.blob(), user)

		expect(response.headers.get('Content-Type')).toBe('application/zip')
		expect(response.headers.get('Content-Disposition')).toMatch(
			/^attachment; filename="takeout-\d{4}-\d{2}-\d{2}\.zip"$/u,
		)
		expect(await asked.json()).toMatchObject({
			format: 'Google Takeout',
			counts: { subscriptions: 0, playlists: 2, history: 0 },
			errors: [],
		})
	})

	it('writes lists longer than a page without a gap', async () => {
		const user = await newUser()
		const ids = Array.from({ length: 2001 }, (_, n) => `tkout${`${n}`.padStart(5, '0')}A`)
		const entries = ids.map((id, n) => ({ id, at: 10_000_000 - n * 1000 }))
		fill(systemPlaylistId(user.id, 'watch_later'), entries)
		fill(systemPlaylistId(user.id, 'history'), entries)

		const response = await download(user, 'takeout', '?types=watchLater,history')
		const parsed = await parseUpload(await response.blob())

		expect(parsed.playlists.items[0].videos.map(({ videoId }) => videoId)).toEqual(ids)
		expect(parsed.history.items.map(({ videoId }) => videoId)).toEqual(ids)
	})
})
