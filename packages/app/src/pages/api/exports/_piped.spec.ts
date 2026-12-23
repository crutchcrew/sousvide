import { afterAll, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { strFromU8, unzipSync } from 'fflate'

import { record, rows, text } from '#/features/import/server/formats/common'
import { db } from '#/server/db'
import { subscriptionsTable, systemPlaylistId } from '#/server/db/schema/library'
import { channelsTable } from '#/server/db/schema/youtube'
import type { User } from '#/server/user'

import { confirm, events, newUser } from '../imports/_fixtures'
import * as warm from '../imports/_warm'
import { exported, fill, seed, stored } from './_fixtures'
import { addPlaylists } from './_playlists'

async function files(user: User, types?: string): Promise<Record<string, string>> {
	const response = await exported(user, 'piped', types)
	const archive = unzipSync(await response.bytes())

	return Object.fromEntries(
		Object.entries(archive).map(([name, bytes]) => [name, strFromU8(bytes)]),
	)
}

/** The channels Piped finds: `fileChange` in its ImportPage.vue at 6ac2c28, for the first two formats. */
function pipedChannels(content: string): string[] {
	if (content.includes('opml')) {
		return []
	}

	return rows(record(JSON.parse(content)).subscriptions)
		.map((row) => record(row))
		.filter((row) => row.service_id === 0)
		.map((row) => text(row.url).slice(-24))
}

/** The playlists Piped makes: `importPlaylistFile` in its PlaylistsPage.vue at 6ac2c28. */
function pipedPlaylists(content: string): Record<string, string[]>[] {
	expect(content).toContain('"Piped"')

	return rows(record(JSON.parse(content)).playlists).map((row) => {
		const { name, videos } = record(row)

		return { [text(name)]: rows(videos).map((url) => text(url).slice(-11)) }
	})
}

function subscribe(userId: string, id: string, title: string): void {
	db.insert(channelsTable).values({ id, title }).onConflictDoNothing().run()
	db.insert(subscriptionsTable).values({ userId, channelId: id }).run()
}

describe('GET /api/exports/piped', () => {
	let warming: Mock<typeof warm.warmAfterImport>

	beforeAll(() => {
		/* Warming fetches from YouTube; none of these tests is about that. */
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
	})

	afterAll(() => {
		warming.mockRestore()
	})

	it('has the two files Piped’s own export writes', async () => {
		const [owner, other] = await Promise.all([newUser(), newUser()])
		seed(owner.id)

		const archive = await files(owner)
		expect(Object.keys(archive)).toEqual(['subscriptions.json', 'playlists.json'])

		const { 'subscriptions.json': subscriptions, 'playlists.json': playlists } = archive
		const seeded = ['exportvid02', 'exportvid01', 'exportvid03']

		expect(pipedChannels(subscriptions)).toEqual([`UC${'e'.repeat(22)}`])

		const document = record(JSON.parse(playlists))

		expect(document).toMatchObject({ format: 'Piped', version: 1 })
		expect(rows(document.playlists).at(-1)).toEqual({
			name: 'Watch later',
			type: 'playlist',
			visibility: 'private',
			videos: [
				'https://youtube.com/watch?v=exportvid03',
				'https://youtube.com/watch?v=exportvid01',
			],
		})
		// Without the empty one, over which Piped stops.
		expect(pipedPlaylists(playlists)).toEqual([
			{ 'private "list"': seeded },
			{ 'unlisted "list"': seeded },
			{ 'public "list"': seeded },
			{ 'Liked videos': ['exportvid01', 'exportvid02'] },
			{ 'Watch later': ['exportvid03', 'exportvid01'] },
		])

		await events(await confirm({ body: subscriptions, user: other, types: 'subscriptions' }))

		expect(stored(other.id).subscriptions.map(({ id }) => id)).toEqual([`UC${'e'.repeat(22)}`])
	})

	it('never looks like OPML to Piped, whatever a channel is called', async () => {
		const owner = await newUser()

		const channels = {
			[`UC${'p'.repeat(22)}`]: String.raw`opml opml \opml`,
			[`UCopml${'p'.repeat(18)}`]: 'OPML 🍲',
		}

		for (const [id, title] of Object.entries(channels)) {
			subscribe(owner.id, id, title)
		}

		const { 'subscriptions.json': content } = await files(owner)

		const names = rows(record(JSON.parse(content)).subscriptions).map((row) => record(row).name)

		expect(content).not.toContain('opml')
		expect(new Set(pipedChannels(content))).toEqual(new Set(Object.keys(channels)))
		expect(new Set(names.map((name) => text(name)))).toEqual(new Set(Object.values(channels)))
	})

	it('cuts long names between characters, even to the same one, and has none that is blank', async () => {
		const owner = await newUser()
		const long = '🍲'.repeat(200)
		addPlaylists(owner.id, [
			[`${long}1`, ['pipedvid_01']],
			[`${long}2`, ['pipedvid_01', 'pipedvid_02']],
			['\0', ['pipedvid_01']],
		])

		const { 'playlists.json': content } = await files(owner)

		expect(pipedPlaylists(content)).toEqual([
			{ [long]: ['pipedvid_01'] },
			{ [long]: ['pipedvid_01', 'pipedvid_02'] },
			{ Playlist: ['pipedvid_01'] },
		])
	})

	it('has empty lists for an empty library, and only the files of what was chosen', async () => {
		const owner = await newUser()
		const empty = await files(owner)

		expect(pipedChannels(empty['subscriptions.json'])).toEqual([])
		expect(pipedPlaylists(empty['playlists.json'])).toEqual([])

		fill(systemPlaylistId(owner.id, 'liked'), [{ id: 'pipedvid_01', at: 1 }])
		addPlaylists(owner.id, [['Not chosen', ['pipedvid_02']]])

		expect(Object.keys(await files(owner, 'subscriptions'))).toEqual(['subscriptions.json'])

		const liked = await files(owner, 'liked')

		expect(Object.keys(liked)).toEqual(['playlists.json'])
		expect(pipedPlaylists(liked['playlists.json'])).toEqual([{ 'Liked videos': ['pipedvid_01'] }])
	})
})
