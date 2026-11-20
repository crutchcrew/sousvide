/** `createPlaylist`, `updatePlaylist` and `deletePlaylist`. */

import { beforeAll, describe, expect, it } from 'bun:test'

import { Parser, type YT } from 'youtubei.js'

import { systemPlaylists } from '#/server/db/schema/library'
import { playlistFactory, youtubePlaylistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory, playlistVideoRawFactory } from '#tests/factories/playlist-video'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { refusal, rejection } from '#tests/helpers/refusal'
import { createTestDb } from '#tests/setup/db'

import { createPlaylist, deletePlaylist, updatePlaylist } from './library'
import { readPlaylistHead } from './playlist'
import { listPlaylistEntries } from './playlist-entries'
import { PlaylistNotFoundError } from './youtube-playlist'

const { db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const bobRow = await userRowFactory.transient({ db }).create({ displayName: 'Bob' })

const alice = userFactory.build({ id: aliceRow.id })

const bob = userFactory.build({ id: bobRow.id })

const nextSpacePage = youtubePlaylistFactory
	.transient({
		items: ['ccccccccccc', 'ddddddddddd'].map((videoId) =>
			Parser.parseItem(playlistVideoRawFactory.transient({ videoId }).build()),
		),
	})
	.build()

const spacePages = youtubePlaylistFactory
	.transient({
		title: 'Space',
		items: ['aaaaaaaaaaa', 'bbbbbbbbbbb'].map((videoId) =>
			Parser.parseItem(playlistVideoRawFactory.transient({ videoId }).build()),
		),
		next: nextSpacePage,
	})
	.build()

/** A YouTube that answers with `first`, and with its `next` page for the continuation. */
function youtube(first: YT.Playlist) {
	return {
		db,
		fetchPlaylist: async () => {
			await Promise.resolve()

			return first
		},
		fetchNext: async () => {
			await Promise.resolve()

			return nextSpacePage
		},
	}
}

/** A YouTube whose first request fails with `error`. */
function failingYoutube(error: Error) {
	return {
		db,
		fetchPlaylist: async (): Promise<YT.Playlist> => {
			await Promise.resolve()

			throw error
		},
	}
}

function order(playlistId: string): string[] {
	return listPlaylistEntries(playlistId, {}, db).entries.map((entry) => entry.videoId)
}

describe('library playlist commands', () => {
	beforeAll(async () => {
		for (const row of systemPlaylists(alice.id)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows, seeded in order.
			await playlistFactory.transient({ db }).create(row)
		}

		await playlistFactory
			.transient({ db })
			.create({ id: 'alicepublic', userId: alice.id, title: 'Public', privacy: 'public' })

		await playlistFactory
			.transient({ db })
			.create({ id: 'aliceprivate', userId: alice.id, title: 'Private' })
	})

	describe('createPlaylist', () => {
		it('creates a private playlist with a trimmed title', async () => {
			expect(await createPlaylist(alice, { title: '  Road trip  ' }, { db })).toMatchObject({
				userId: alice.id,
				kind: null,
				title: 'Road trip',
				description: '',
				privacy: 'private',
				videoCount: 0,
				author: 'Alice',
			})
		})

		it.each(['Road trip', 'Liked videos'])(
			'answers 409 for the title %p, which the user already has',
			async (title) => {
				expect(await rejection(createPlaylist(alice, { title }, { db }))).toEqual({
					status: 409,
					code: 'PLAYLIST_TITLE_TAKEN',
				})
			},
		)

		it('lets another user take the same title', async () => {
			expect(await createPlaylist(bob, { title: 'Road trip' }, { db })).toMatchObject({
				title: 'Road trip',
			})
		})

		it.each([
			['a blank title', { title: '   ' }, 'INVALID_TITLE'],
			['no title and no source', {}, 'INVALID_TITLE'],
			['a title of 151 characters', { title: 'x'.repeat(151) }, 'INVALID_TITLE'],
			[
				'a description of 501 characters',
				{ title: 'Long', description: 'x'.repeat(501) },
				'INVALID_DESCRIPTION',
			],
		])('answers 400 for %s', async (_, input, code) => {
			expect(await rejection(createPlaylist(alice, input, { db }))).toEqual({ status: 400, code })
		})

		describe('with a source', () => {
			const space = youtube(spacePages)

			it("copies every page in order, under the YouTube playlist's title", async () => {
				const head = await createPlaylist(alice, { source: 'PLspace0000000001' }, space)

				expect([head.title, head.videoCount, order(head.id)]).toEqual([
					'Space',
					4,
					['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd'],
				])
			})

			it('gives a second copy the title with (2), and a third (3)', async () => {
				const second = await createPlaylist(alice, { source: 'PLspace0000000001' }, space)
				const third = await createPlaylist(alice, { source: 'PLspace0000000001' }, space)

				expect([second.title, third.title]).toEqual(['Space (2)', 'Space (3)'])
			})

			it('answers 409 for a title the caller chose and already has', async () => {
				const taken = createPlaylist(alice, { title: 'Space', source: 'PLspace0000000001' }, space)

				expect(await rejection(taken)).toEqual({ status: 409, code: 'PLAYLIST_TITLE_TAKEN' })
			})

			it('answers 422 for a playlist without videos', async () => {
				const empty = youtube(youtubePlaylistFactory.transient({ title: 'Empty' }).build())
				const copy = createPlaylist(alice, { source: 'PLempty0000000001' }, empty)

				expect(await rejection(copy)).toEqual({ status: 422, code: 'EMPTY_PLAYLIST' })
			})

			it('answers 404 for a playlist YouTube does not have', async () => {
				const gone = failingYoutube(new PlaylistNotFoundError('PLgone00000000001'))
				const copy = createPlaylist(alice, { source: 'PLgone00000000001' }, gone)

				expect(await rejection(copy)).toEqual({ status: 404, code: 'PLAYLIST_NOT_FOUND' })
			})

			it('answers 502 when YouTube fails', async () => {
				const down = failingYoutube(new Error('timeout'))
				const copy = createPlaylist(alice, { source: 'PLdown00000000001' }, down)

				expect(await rejection(copy)).toEqual({ status: 502, code: 'UPSTREAM' })
			})

			it('answers 400 for a source that is not a playlist id', async () => {
				const copy = createPlaylist(alice, { source: 'not an id' }, space)

				expect(await rejection(copy)).toEqual({ status: 400, code: 'INVALID_PLAYLIST_ID' })
			})
		})
	})

	describe('updatePlaylist', () => {
		beforeAll(async () => {
			await playlistFactory
				.transient({ db })
				.create({ id: 'aliceedits', userId: alice.id, title: 'Edits' })
		})

		it('changes the fields it is given and answers the head', () => {
			expect(
				updatePlaylist(
					alice,
					{ playlistId: 'aliceedits', title: ' Edited ', privacy: 'unlisted' },
					db,
				),
			).toMatchObject({ id: 'aliceedits', title: 'Edited', description: '', privacy: 'unlisted' })
		})

		it('keeps its own title without a conflict', () => {
			expect(
				updatePlaylist(
					alice,
					{ playlistId: 'aliceedits', title: 'Edited', description: 'Notes' },
					db,
				),
			).toMatchObject({ title: 'Edited', description: 'Notes' })
		})

		it("answers 409 for the title of another of the user's playlists", () => {
			expect(
				refusal(() => {
					updatePlaylist(alice, { playlistId: 'aliceedits', title: 'Private' }, db)
				}),
			).toEqual({ status: 409, code: 'PLAYLIST_TITLE_TAKEN' })
		})

		it.each(['WL', 'LL', 'HL'])('answers 403 for the system playlist %s', (playlistId) => {
			expect(
				refusal(() => {
					updatePlaylist(alice, { playlistId, title: 'Mine' }, db)
				}),
			).toEqual({ status: 403, code: 'SYSTEM_PLAYLIST' })
		})

		it("refuses another user's playlist and leaves its title", () => {
			expect([
				refusal(() => {
					updatePlaylist(bob, { playlistId: 'aliceprivate', title: 'Taken over' }, db)
				}),
				refusal(() => {
					updatePlaylist(bob, { playlistId: 'alicepublic', title: 'Taken over' }, db)
				}),
				readPlaylistHead('alicepublic', db)?.title,
			]).toEqual([
				{ status: 404, code: 'PLAYLIST_NOT_FOUND' },
				{ status: 403, code: 'FORBIDDEN' },
				'Public',
			])
		})
	})

	describe('deletePlaylist', () => {
		it('deletes the playlist and its entries', async () => {
			await playlistFactory
				.transient({ db })
				.create({ id: 'alicedeletes', userId: alice.id, title: 'Deletes' })

			await videoFactory.transient({ db }).create({ id: 'eeeeeeeeeee' })

			await playlistVideoFactory
				.transient({ db })
				.create({ playlistId: 'alicedeletes', videoId: 'eeeeeeeeeee' })

			deletePlaylist(alice, 'alicedeletes', db)

			expect([readPlaylistHead('alicedeletes', db), order('alicedeletes')]).toEqual([null, []])
		})

		it.each(['WL', 'LL', 'HL'])('answers 403 for the system playlist %s', (playlistId) => {
			expect(
				refusal(() => {
					deletePlaylist(alice, playlistId, db)
				}),
			).toEqual({ status: 403, code: 'SYSTEM_PLAYLIST' })
		})

		it("refuses another user's playlist and keeps it", () => {
			expect([
				refusal(() => {
					deletePlaylist(bob, 'aliceprivate', db)
				}),
				refusal(() => {
					deletePlaylist(bob, 'alicepublic', db)
				}),
				readPlaylistHead('aliceprivate', db)?.id,
				readPlaylistHead('alicepublic', db)?.id,
			]).toEqual([
				{ status: 404, code: 'PLAYLIST_NOT_FOUND' },
				{ status: 403, code: 'FORBIDDEN' },
				'aliceprivate',
				'alicepublic',
			])
		})
	})
})
