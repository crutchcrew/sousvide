import { describe, expect, it } from 'bun:test'

import { and, asc, eq, isNull } from 'drizzle-orm'

import { db } from '#/server/db'
import {
	playlistsTable,
	playlistVideosTable,
	systemPlaylists,
	type PLAYLIST_PRIVACY,
} from '#/server/db/schema/library'
import { userRowFactory } from '#tests/factories/user'
import {
	freeTube,
	invidious,
	newPipe,
	takeout,
	tubeHausBackup,
	tubeHausInvidious,
} from '#tests/helpers/exports'

import { importUpload, parseUpload, sectionsFound } from './file'
import { importPlaylists } from './store'

function playlistOrder(userId: string, title: string): string[] {
	return db
		.select({ videoId: playlistVideosTable.videoId })
		.from(playlistVideosTable)
		.innerJoin(playlistsTable, eq(playlistsTable.id, playlistVideosTable.playlistId))
		.where(and(eq(playlistsTable.userId, userId), eq(playlistsTable.title, title)))
		.orderBy(asc(playlistVideosTable.rank))
		.all()
		.map((row) => row.videoId)
}

/** The user's own playlists by title, each with its privacy and videos. */
function library(userId: string) {
	const lists = db
		.select({ title: playlistsTable.title, privacy: playlistsTable.privacy })
		.from(playlistsTable)
		.where(and(eq(playlistsTable.userId, userId), isNull(playlistsTable.kind)))
		.all()

	return Object.fromEntries(
		lists.map(({ title, privacy }) => [title, [privacy, ...playlistOrder(userId, title)]]),
	)
}

async function newUser(): Promise<string> {
	const user = await userRowFactory
		.transient({ db })
		.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

	db.insert(playlistsTable).values(systemPlaylists(user.id)).run()

	return user.id
}

async function upload(userId: string, bytes: Uint8Array): Promise<void> {
	const parsed = await parseUpload(new Blob([new Uint8Array(bytes)]))

	await importUpload(userId, parsed, { selected: sectionsFound(parsed) })
}

function share(userId: string, title: string, privacy: (typeof PLAYLIST_PRIVACY)[number]): void {
	db.insert(playlistsTable).values({ userId, title, privacy }).run()
}

describe('keeps the videos of another app out of a shared playlist', () => {
	const first = 'another0000'
	const second = 'another0004'

	for (const [format, encode] of [
		['Invidious', invidious],
		['TubeHaus-shaped Invidious', tubeHausInvidious],
		['TubeHaus backup', tubeHausBackup],
		['NewPipe', newPipe],
		['FreeTube', freeTube],
		['Google Takeout', takeout],
	] as const) {
		for (const privacy of ['public', 'unlisted'] as const) {
			it(`${format}: a same-titled ${privacy} playlist gets a private one beside it, once`, async () => {
				const userId = await newUser()

				share(userId, 'Mix', privacy)
				await upload(userId, encode({ Mix: [first] }))

				expect(library(userId)).toEqual({
					Mix: [privacy],
					'Mix (imported)': ['private', first],
				})

				await upload(userId, encode({ Mix: [first] }))

				expect(library(userId)).toEqual({
					Mix: [privacy],
					'Mix (imported)': ['private', first],
				})
			})
		}

		it(`${format}: an “(imported)” playlist that was shared too is left for the next suffix`, async () => {
			const userId = await newUser()

			share(userId, 'Mix', 'public')
			share(userId, 'Mix (imported)', 'unlisted')
			await upload(userId, encode({ Mix: [first] }))

			expect(library(userId)).toEqual({
				Mix: ['public'],
				'Mix (imported)': ['unlisted'],
				'Mix (imported) (imported)': ['private', first],
			})
		})

		it(`${format}: a private playlist with the same title is merged into`, async () => {
			const userId = await newUser()

			await upload(userId, encode({ Mix: [first] }))
			await upload(userId, encode({ Mix: [second, first] }))

			expect(library(userId)).toEqual({ Mix: ['private', second, first] })
		})

		it(`${format}: the second part of a split private playlist stays out of a public one with its title`, async () => {
			const userId = await newUser()

			share(userId, 'Long (part 2)', 'public')
			await upload(userId, encode({ Long: [first], 'Long (part 2)': [second] }))

			expect(library(userId)).toEqual({
				Long: ['private', first],
				'Long (part 2)': ['public'],
				'Long (part 2) (imported)': ['private', second],
			})
		})
	}

	it('takes no privacy from an import that is not a sousvide backup', async () => {
		const userId = await newUser()

		const playlist = {
			title: 'Mix',
			kind: null,
			privacy: 'public',
			videos: [{ videoId: first, addedAt: 1000 }],
		} as const

		share(userId, 'Mix', 'public')
		await importPlaylists(userId, [{ ...playlist, videos: [...playlist.videos] }])

		expect(library(userId)).toEqual({
			Mix: ['public'],
			'Mix (imported)': ['private', first],
		})
	})
})
