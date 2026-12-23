import { describe, expect, it } from 'bun:test'

import { record, rows, type JsonRecord } from '#/features/import/server/formats/common'
import { parseExport } from '#/features/import/server/formats/detect'
import { systemPlaylistId } from '#/server/db/schema/library'

import { newUser } from '../imports/_fixtures'
import { seedAwkward, TITLES } from './_awkward-library'
import { download, downloadFiles } from './_download'
import { fill, seed } from './_fixtures'

const PROFILES = 'freetube-profiles.db'

const PLAYLISTS = 'freetube-playlists.db'

const HISTORY = 'freetube-history.db'

/** Reads a file as FreeTube does: what follows the last newline is dropped, and each line has to parse. */
function lines(file = ''): JsonRecord[] {
	return file
		.split('\n')
		.slice(0, -1)
		.map((line) => record(JSON.parse(line)))
}

describe('GET /api/exports/freetube', () => {
	it('comes back through our own import, without what FreeTube has no place for', async () => {
		const user = await newUser()
		const { channel, known, unknown, orphan } = await seedAwkward(user.id)

		const files = await downloadFiles(user, 'freetube')

		const [profiles, playlists, history] = await Promise.all(
			[PROFILES, PLAYLISTS, HISTORY].map(async (name) =>
				parseExport(new TextEncoder().encode(files[name])),
			),
		)

		const own = [
			{ videoId: known.id, addedAt: 1_700_000_002_345 },
			{ videoId: unknown.id, addedAt: 1_700_000_001_000 },
		]

		expect(profiles).toMatchObject({
			format: 'FreeTube',
			subscriptions: { items: [{ channelId: channel.id, title: channel.title }], skipped: 0 },
		})
		expect(playlists.playlists).toEqual({
			items: [
				{
					title: 'Favorites',
					kind: null,
					videos: [{ videoId: known.id, addedAt: 1_700_000_004_000 }],
				},
				{
					title: 'Watch Later',
					kind: null,
					videos: [{ videoId: orphan.id, addedAt: 1_700_000_003_000 }],
				},
				...[
					...TITLES.slice(0, 8),
					// FreeTube keeps no spaces around a name, and has its own Favorites and Watch Later.
					'Mix (2)',
					'Favorites (2)',
					'Favorites (2) (2)',
					'Watch Later (2)',
					'liked videos',
				].map((title) => ({ title, kind: null, videos: own })),
				{ title: 'Empty', kind: null, videos: [] },
			],
			skipped: 0,
		})
		expect(history.history.skipped).toBe(0)
		expect(history.history.items.toSorted((a, b) => b.watchedAt - a.watchedAt)).toMatchObject([
			{ videoId: unknown.id, watchedAt: 1_700_000_007_000, title: null },
			{ videoId: known.id, watchedAt: 1_700_000_006_789, title: known.title },
			{ videoId: orphan.id, watchedAt: 1_700_000_005_000, title: orphan.title },
		])
	})

	it('puts Liked and Watch later into the built-in playlists, and no other playlist with them', async () => {
		const user = await newUser()
		await seedAwkward(user.id)

		const files = await downloadFiles(user, 'freetube')
		const [favorites, watchLater, ...own] = lines(files[PLAYLISTS])

		expect(favorites).toMatchObject({ _id: 'favorites', playlistName: 'Favorites' })
		expect(watchLater).toMatchObject({ _id: 'watchLater', playlistName: 'Watch Later' })

		for (const playlist of own) {
			expect(playlist).not.toHaveProperty('_id')
			expect(['Favorites', 'Watch Later']).not.toContain(playlist.playlistName)
		}
	})

	it('has every key FreeTube and LibreTube require, also where the value is unknown', async () => {
		const user = await newUser()
		const { channel, known, unknown } = await seedAwkward(user.id)

		const files = await downloadFiles(user, 'freetube')
		const [profile] = lines(files[PROFILES])
		const playlist = lines(files[PLAYLISTS]).at(2)
		const history = lines(files[HISTORY])

		expect(profile).toEqual({
			_id: 'allChannels',
			name: 'All Channels',
			bgColor: '#000000',
			textColor: '#FFFFFF',
			subscriptions: [{ id: channel.id, name: channel.title, thumbnail: null }],
		})
		expect(playlist).toEqual({
			playlistName: TITLES[0],
			description: 'One, "two"\nthree',
			videos: [
				{
					videoId: known.id,
					title: known.title,
					author: channel.title,
					authorId: channel.id,
					type: 'video',
					lengthSeconds: 90,
					timeAdded: 1_700_000_002_345,
				},
				{
					videoId: unknown.id,
					title: '',
					author: '',
					authorId: '',
					type: 'video',
					lengthSeconds: 0,
					timeAdded: 1_700_000_001_000,
				},
			],
		})
		expect(history).toHaveLength(3)
		expect(history).toContainEqual({
			videoId: known.id,
			title: known.title,
			author: channel.title,
			authorId: channel.id,
			type: 'video',
			published: null,
			description: '',
			lengthSeconds: 90.4,
			watchProgress: 45.25,
			timeWatched: 1_700_000_006_789,
			isLive: false,
		})
		expect(history).toContainEqual({
			videoId: unknown.id,
			title: '',
			author: '',
			authorId: '',
			type: 'video',
			published: null,
			description: '',
			lengthSeconds: null,
			watchProgress: 0,
			timeWatched: 1_700_000_007_000,
			isLive: false,
		})
	})

	it('has a video watched without a position as watched to its end', async () => {
		const user = await newUser()
		const { known } = await seedAwkward(user.id)
		const other = await newUser()
		fill(systemPlaylistId(other.id, 'history'), [{ id: known.id, at: 1000 }])

		const { [HISTORY]: history } = await downloadFiles(other, 'freetube')

		expect(lines(history)).toMatchObject([{ videoId: known.id, watchProgress: 90.4 }])
	})

	it('ends each file in one newline, and leaves an empty history empty', async () => {
		const [owner, newcomer] = await Promise.all([newUser(), newUser()])
		seed(owner.id)

		const files = await downloadFiles(owner, 'freetube')
		const empty = await downloadFiles(newcomer, 'freetube')

		expect(Object.keys(files)).toEqual([PROFILES, PLAYLISTS, HISTORY])

		for (const file of [...Object.values(files), empty[PROFILES], empty[PLAYLISTS]]) {
			expect(file).toMatch(/[^\n]\n$/u)
			expect(file).not.toContain('\n\n')
		}

		expect(empty[HISTORY]).toBe('')
		expect(lines(empty[PROFILES])).toMatchObject([{ subscriptions: [] }])
		expect(lines(empty[PLAYLISTS])).toMatchObject([
			{ _id: 'favorites', videos: [] },
			{ _id: 'watchLater', videos: [] },
		])
	})

	it('leaves out the files and playlists that were not chosen', async () => {
		const user = await newUser()
		await seedAwkward(user.id)

		const liked = await downloadFiles(user, 'freetube', '?types=liked')
		const own = await downloadFiles(user, 'freetube', '?types=playlists,subscriptions')

		expect(Object.keys(liked)).toEqual([PLAYLISTS])
		expect(lines(liked[PLAYLISTS])).toMatchObject([{ _id: 'favorites' }])
		expect(Object.keys(own)).toEqual([PROFILES, PLAYLISTS])
		// The names of the built-in playlists stay taken: FreeTube has them anyway.
		expect(lines(own[PLAYLISTS]).map(({ playlistName }) => playlistName)).not.toContain('Favorites')
	})

	it('writes a playlist longer than a page as one line', async () => {
		const user = await newUser()
		const ids = Array.from({ length: 2001 }, (_, n) => `freet${`${n}`.padStart(6, '0')}`)
		fill(
			systemPlaylistId(user.id, 'watch_later'),
			ids.map((id, n) => ({ id, at: 10_000 - n })),
		)

		const files = await downloadFiles(user, 'freetube', '?types=watchLater')
		const [{ videos }] = lines(files[PLAYLISTS])

		expect(rows(videos)).toHaveLength(2001)
		expect(rows(videos).at(-1)).toMatchObject({ videoId: ids[2000], timeAdded: 8000 })
	})

	it('downloads as a dated ZIP', async () => {
		const response = await download(await newUser(), 'freetube')
		await response.body?.cancel()

		expect(response.headers.get('Content-Type')).toBe('application/zip')
		expect(response.headers.get('Content-Disposition')).toMatch(
			/^attachment; filename="freetube-\d{4}-\d{2}-\d{2}\.zip"$/u,
		)
	})
})
