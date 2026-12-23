import { afterAll, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { record } from '#/features/import/server/formats/common'
import type { JsonValue } from '#/lib/json'
import { db } from '#/server/db'
import { playlistsTable, subscriptionsTable, systemPlaylistId } from '#/server/db/schema/library'
import { channelsTable } from '#/server/db/schema/youtube'
import type { User } from '#/server/user'

import { confirm, events, newUser } from '../imports/_fixtures'
import * as warm from '../imports/_warm'
import { exported, fill, stored } from './_fixtures'

const CHANNEL = `UC${'i'.repeat(22)}`

const ALL = 'subscriptions,playlists,history'

function ids(prefix: string, count: number): string[] {
	return Array.from({ length: count }, (_, n) => `${prefix}${n}`.padEnd(11, '_'))
}

/** A user's own playlist with these videos, from the top. */
function addPlaylist(
	user: User,
	playlist: { title: string; description?: string; privacy?: 'public' | 'unlisted'; at?: number },
	videos: string[] = [],
): void {
	const { at = 0, ...values } = playlist

	const { id } = db
		.insert(playlistsTable)
		.values({ userId: user.id, createdAt: new Date(at), ...values })
		.returning({ id: playlistsTable.id })
		.get()

	fill(
		id,
		videos.map((videoId) => ({ id: videoId, at: 100 })),
	)
}

/** A small library: what every reader of this format has to get from the file. */
function seed(user: User): void {
	db.insert(channelsTable).values({ id: CHANNEL, title: 'Kitchen' }).onConflictDoNothing().run()
	db.insert(subscriptionsTable).values({ userId: user.id, channelId: CHANNEL }).run()
	addPlaylist(user, { title: 'Mix', description: 'Line\ntwo', privacy: 'public', at: 1 }, [
		'invidious02',
		'invidious01',
	])
	addPlaylist(user, { title: 'Shared', privacy: 'unlisted', at: 2 })
	fill(systemPlaylistId(user.id, 'liked'), [{ id: 'invidious03', at: 10 }])
	fill(systemPlaylistId(user.id, 'watch_later'), [{ id: 'invidious04', at: 10 }])
	fill(systemPlaylistId(user.id, 'history'), [
		{ id: 'invidious01', at: 30 },
		{ id: 'invidious03', at: 20 },
		{ id: 'invidious02', at: 10 },
	])
}

async function document(
	user: User,
	format: string,
	types?: string,
): Promise<Record<string, JsonValue | undefined>> {
	const response = await exported(user, format, types)

	return record(JSON.parse(await response.text()))
}

const PLAYLISTS = [
	{
		title: 'Mix',
		description: 'Line\ntwo',
		privacy: 'Public',
		videos: ['invidious02', 'invidious01'],
	},
	{ title: 'Shared', description: '', privacy: 'Unlisted', videos: [] },
	{ title: 'Liked videos', description: '', privacy: 'Private', videos: ['invidious03'] },
	{ title: 'Watch later', description: '', privacy: 'Private', videos: ['invidious04'] },
]

describe('Invidious and TubeHaus exports', () => {
	let warming: Mock<typeof warm.warmAfterImport>

	beforeAll(() => {
		/* Warming fetches from YouTube; none of these tests is about that. */
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
	})

	afterAll(() => {
		warming.mockRestore()
	})

	it('Invidious: the last watch at the end, and no preferences to overwrite the user’s', async () => {
		const user = await newUser()
		seed(user)

		const response = await exported(user, 'invidious')

		expect(response.headers.get('Content-Disposition')).toMatch(
			/filename="invidious-export-\d{4}-\d{2}-\d{2}\.json"$/u,
		)
		expect(await response.json()).toEqual({
			subscriptions: [CHANNEL],
			watch_history: ['invidious02', 'invidious03', 'invidious01'],
			playlists: PLAYLISTS,
		})
	})

	it('TubeHaus: the last watch first, empty preferences, and no playlist details', async () => {
		const user = await newUser()
		seed(user)

		const response = await exported(user, 'tubehaus')

		expect(response.headers.get('Content-Disposition')).toMatch(
			/filename="tubehaus-export-\d{4}-\d{2}-\d{2}\.json"$/u,
		)
		expect(await response.json()).toEqual({
			subscriptions: [CHANNEL],
			preferences: {},
			watch_history: ['invidious01', 'invidious03', 'invidious02'],
			playlists: PLAYLISTS.map(({ title, videos }) => ({
				title,
				description: '',
				privacy: 'Private',
				videos,
			})),
		})
	})

	it.each(['invidious', 'tubehaus'])('%s: our import reads it back', async (format) => {
		const [owner, other] = await Promise.all([newUser(), newUser()])
		seed(owner)

		const response = await exported(owner, format)
		await events(await confirm({ body: await response.text(), user: other, types: ALL }))
		const { subscriptions, history, playlists } = stored(other.id)

		expect(subscriptions).toMatchObject([{ id: CHANNEL }])
		expect(history.map(({ videoId }) => videoId)).toEqual([
			'invidious01',
			'invidious03',
			'invidious02',
		])

		const lists = Object.fromEntries(
			playlists.map(({ title, videos }) => [title, videos.map(({ videoId }) => videoId)]),
		)

		// The import has its own Liked videos and Watch later, so these come back beside them.
		expect(lists).toEqual({
			Mix: ['invidious02', 'invidious01'],
			Shared: [],
			'Liked videos (imported)': ['invidious03'],
			'Watch later (imported)': ['invidious04'],
		})
	})

	it.each(['invidious', 'tubehaus'])(
		'%s: our import keeps a playlist apart from the built-in list it is named after',
		async (format) => {
			const [owner, other] = await Promise.all([newUser(), newUser()])
			addPlaylist(owner, { title: 'Liked videos (imported)', at: 1 }, ['invidious01'])
			fill(systemPlaylistId(owner.id, 'liked'), [{ id: 'invidious03', at: 10 }])

			const response = await exported(owner, format)
			await events(await confirm({ body: await response.text(), user: other, types: 'playlists' }))

			// Both can be created in the same millisecond, so their stored order says nothing.
			const playlists = stored(other.id)
				.playlists.map(({ title, videos }) => ({
					title,
					ids: videos.map(({ videoId }) => videoId),
				}))
				.toSorted((a, b) => a.title.localeCompare(b.title))

			expect(playlists).toEqual([
				{ title: 'Liked videos (2)', ids: ['invidious03'] },
				{ title: 'Liked videos (imported)', ids: ['invidious01'] },
			])
		},
	)

	it.each(['invidious', 'tubehaus'])(
		'%s: has only what was chosen, and always a list of subscriptions',
		async (format) => {
			const user = await newUser()
			seed(user)

			expect(await document(user, format, 'liked')).toMatchObject({
				subscriptions: [],
				playlists: [{ title: 'Liked videos' }],
			})
			expect(Object.keys(await document(user, format, 'history'))).not.toContain('playlists')
			expect(Object.keys(await document(user, format, 'subscriptions'))).not.toContain(
				'watch_history',
			)
		},
	)

	it.each([
		['invidious', 500],
		['tubehaus', 5000],
	])('%s: splits a playlist at %d videos', async (format, limit) => {
		const user = await newUser()
		const videos = ids(format[0], limit * 2 + 1)
		addPlaylist(user, { title: 'Long', at: 1 }, videos)
		addPlaylist(user, { title: 'Exact', at: 2 }, videos.slice(0, limit))
		addPlaylist(user, { title: 'Long (part 2)', at: 3 })

		const { playlists } = await document(user, format, 'playlists')

		expect(playlists).toMatchObject([
			{ title: 'Long', videos: videos.slice(0, limit) },
			{ title: 'Long (part 2)', videos: videos.slice(limit, limit * 2) },
			{ title: 'Long (part 3)', videos: videos.slice(limit * 2) },
			{ title: 'Exact', videos: videos.slice(0, limit) },
			{ title: 'Long (part 2) (2)', videos: [] },
		])
	})

	it('cuts titles to what each app keeps, between characters, and keeps them apart', async () => {
		const user = await newUser()
		addPlaylist(user, { title: `${'🍲'.repeat(200)}a`, at: 1 })
		addPlaylist(user, { title: `${'🍲'.repeat(200)}b`, at: 2 })
		addPlaylist(user, { title: `x${'👨‍👩‍👧'.repeat(100)}`, at: 3 })
		addPlaylist(user, { title: 'Salt <b>& pepper\n', description: 'a\0b', at: 4 })
		addPlaylist(user, { title: '<>', at: 5 })

		const { playlists: invidious } = await document(user, 'invidious', 'playlists')
		const { playlists: tubehaus } = await document(user, 'tubehaus', 'playlists')

		expect(invidious).toMatchObject([
			{ title: '🍲'.repeat(37) },
			{ title: `${'🍲'.repeat(36)} (2)` },
			{ title: `x${'👨‍👩‍👧'.repeat(8)}` },
			{ title: 'Salt  b & pepper', description: 'ab' },
			{ title: 'Playlist' },
		])
		expect(tubehaus).toMatchObject([
			{ title: '🍲'.repeat(75) },
			{ title: `${'🍲'.repeat(73)} (2)` },
			{ title: `x${'👨‍👩‍👧'.repeat(18)}` },
			{},
			{},
		])
	})
})
