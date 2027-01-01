import { beforeAll, describe, expect, it } from 'bun:test'

import { systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import {
	isSystemPlaylistAlias,
	listPlaylists,
	playlistAlias,
	readPlaylistHead,
	titleTaken,
} from './playlist'

const { db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const bobRow = await userRowFactory.transient({ db }).create({ displayName: 'Bob' })

const alice = userFactory.build({ id: aliceRow.id })

const likedId = systemPlaylistId(alice.id, 'liked')

describe('playlist', () => {
	beforeAll(async () => {
		// Explicit creation times: the list is oldest first, and the factory's sequence is shared between files.
		for (const [index, row] of [
			...systemPlaylists(alice.id),
			...systemPlaylists(bobRow.id),
		].entries()) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Six rows, seeded in order.
			await playlistFactory.transient({ db }).create({ ...row, createdAt: new Date(index) })
		}

		await playlistFactory
			.transient({ db })
			.create({ id: 'mixes', userId: alice.id, title: 'Mixes', privacy: 'public' })

		await videoFactory.transient({ db }).create({ id: 'aaaaaaaaaaa' })
		await videoFactory.transient({ db }).create({ id: 'bbbbbbbbbbb' })

		await playlistVideoFactory
			.transient({ db })
			.create({ playlistId: 'mixes', videoId: 'aaaaaaaaaaa', rank: 'a2' })

		await playlistVideoFactory
			.transient({ db })
			.create({ playlistId: 'mixes', videoId: 'bbbbbbbbbbb', rank: 'a1' })
	})

	describe('readPlaylistHead', () => {
		it('reads the head with the owner as its author', () => {
			expect(readPlaylistHead('mixes', db)).toMatchObject({
				id: 'mixes',
				userId: alice.id,
				kind: null,
				title: 'Mixes',
				privacy: 'public',
				videoCount: 2,
				author: 'Alice',
			})
		})

		it('is null for an id that names no playlist', () => {
			expect(readPlaylistHead('nope', db)).toBeNull()
		})
	})

	describe('listPlaylists', () => {
		it("lists the user's playlists without history, the system ones first", () => {
			expect(listPlaylists(alice, {}, db).map((row) => row.kind)).toEqual([
				'watch_later',
				'liked',
				null,
			])
		})

		it('includes history when asked', () => {
			expect(listPlaylists(alice, { history: true }, db).map((row) => row.kind)).toContain(
				'history',
			)
		})

		it("carries the top video as the cover, null for an empty playlist's", () => {
			expect(
				listPlaylists(alice, {}, db).map(({ id, firstVideoId }) => ({ id, firstVideoId })),
			).toEqual([
				{ id: systemPlaylistId(alice.id, 'watch_later'), firstVideoId: null },
				{ id: likedId, firstVideoId: null },
				{ id: 'mixes', firstVideoId: 'bbbbbbbbbbb' },
			])
		})

		it('plays from the top video that can be watched, null when there is none', async () => {
			const daveRow = await userRowFactory.transient({ db }).create()
			const dave = userFactory.build({ id: daveRow.id })
			const later = new Date(Date.now() + 86_400_000)

			await videoFactory.transient({ db }).create({ id: 'membersVid0', membersOnly: true })
			await videoFactory.transient({ db }).create({ id: 'goneVideo00', unavailable: true })
			await videoFactory.transient({ db }).create({ id: 'upcomingVd0', scheduledAt: later })

			for (const [id, videoIds] of Object.entries({
				mixed: ['membersVid0', 'goneVideo00', 'upcomingVd0', 'aaaaaaaaaaa', 'bbbbbbbbbbb'],
				locked: ['membersVid0'],
			})) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- The entries need their playlist.
				await playlistFactory.transient({ db }).create({ id, userId: dave.id })

				for (const [index, videoId] of videoIds.entries()) {
					// oxlint-disable-next-line eslint/no-await-in-loop -- Five rows, seeded in order.
					await playlistVideoFactory
						.transient({ db })
						.create({ playlistId: id, videoId, rank: `a${index}` })
				}
			}

			expect(
				listPlaylists(dave, {}, db).map(({ id, firstVideoId, playVideoId }) => ({
					id,
					firstVideoId,
					playVideoId,
				})),
			).toEqual([
				{ id: 'mixed', firstVideoId: 'membersVid0', playVideoId: 'aaaaaaaaaaa' },
				{ id: 'locked', firstVideoId: 'membersVid0', playVideoId: null },
			])
		})

		it("leaves out another user's playlists", () => {
			expect(listPlaylists(alice, { history: true }, db).map((row) => row.userId)).toEqual(
				Array.from({ length: 4 }, () => alice.id),
			)
		})
	})

	describe('playlistAlias', () => {
		it.each([
			['WL', 'watch_later'],
			['LL', 'liked'],
			['HL', 'history'],
		] as const)("names the viewer's own system playlist %s", (alias, kind) => {
			const head = { id: systemPlaylistId(alice.id, kind), userId: alice.id, kind }

			expect(playlistAlias(head, alice.id)).toBe(alias)
		})

		it('keeps the full id of a custom playlist', () => {
			expect(playlistAlias({ id: 'mixes', userId: alice.id, kind: null }, alice.id)).toBe('mixes')
		})

		it("keeps the full id of another user's system playlist, and for a guest", () => {
			const head = { id: likedId, userId: alice.id, kind: 'liked' as const }

			expect([playlistAlias(head, bobRow.id), playlistAlias(head, null)]).toEqual([
				likedId,
				likedId,
			])
		})
	})

	describe('isSystemPlaylistAlias', () => {
		it('is true for exactly WL, LL and HL', () => {
			expect(
				['WL', 'LL', 'HL', likedId, 'wl', 'PL'].map((id) => isSystemPlaylistAlias(id)),
			).toEqual([true, true, true, false, false, false])
		})
	})

	describe('titleTaken', () => {
		it("is true for a title the user has, a system playlist's included", () => {
			expect([
				titleTaken(alice.id, 'Mixes', { db }),
				titleTaken(alice.id, 'Liked videos', { db }),
			]).toEqual([true, true])
		})

		it("is false for the excepted playlist's own title, a free title and another user's", () => {
			expect([
				titleTaken(alice.id, 'Mixes', { exceptId: 'mixes', db }),
				titleTaken(alice.id, 'Other', { db }),
				titleTaken(bobRow.id, 'Mixes', { db }),
			]).toEqual([false, false, false])
		})
	})
})
