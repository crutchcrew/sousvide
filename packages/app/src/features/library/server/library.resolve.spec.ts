/** `resolvePlaylist` and `playlistsContaining`; the other commands have a spec file each. */

import { beforeAll, describe, expect, it } from 'bun:test'

import { systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { refusal } from '#tests/helpers/refusal'
import { createTestDb } from '#tests/setup/db'

import { playlistsContaining, resolvePlaylist } from './library'

const { db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const bobRow = await userRowFactory.transient({ db }).create({ displayName: 'Bob' })

const alice = userFactory.build({ id: aliceRow.id })

const bob = userFactory.build({ id: bobRow.id })

const aliceWatchLaterId = systemPlaylistId(alice.id, 'watch_later')

describe('resolvePlaylist', () => {
	beforeAll(async () => {
		for (const row of [...systemPlaylists(alice.id), ...systemPlaylists(bob.id)]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Six rows, seeded in order.
			await playlistFactory.transient({ db }).create(row)
		}

		await playlistFactory
			.transient({ db })
			.create({ id: 'alicepublic', userId: alice.id, title: 'Public', privacy: 'public' })

		await playlistFactory
			.transient({ db })
			.create({ id: 'aliceunlisted', userId: alice.id, title: 'Unlisted', privacy: 'unlisted' })

		await playlistFactory
			.transient({ db })
			.create({ id: 'aliceprivate', userId: alice.id, title: 'Private' })
	})

	describe('with an alias', () => {
		it.each(['WL', 'LL', 'HL'])("resolves %s to the caller's own system playlist", (alias) => {
			expect(resolvePlaylist(alice, alias, { write: true, db })).toMatchObject({
				id: alias + alice.id,
				userId: alice.id,
			})
		})

		it('asks an anonymous caller to sign in', () => {
			expect(
				refusal(() => {
					resolvePlaylist(null, 'WL', { write: false, db })
				}),
			).toEqual({ status: 401, code: 'UNAUTHENTICATED' })
		})
	})

	describe('with a raw system playlist id', () => {
		it("resolves the caller's own", () => {
			expect(resolvePlaylist(alice, aliceWatchLaterId, { write: true, db }).id).toBe(
				aliceWatchLaterId,
			)
		})

		it.each([false, true])("hides another user's as a 404 (write: %p)", (write) => {
			expect(
				refusal(() => {
					resolvePlaylist(bob, aliceWatchLaterId, { write, db })
				}),
			).toEqual({ status: 404, code: 'PLAYLIST_NOT_FOUND' })
		})
	})

	describe('with a custom playlist id', () => {
		it.each([false, true])(
			"hides another user's private playlist as a 404 (write: %p)",
			(write) => {
				expect(
					refusal(() => {
						resolvePlaylist(bob, 'aliceprivate', { write, db })
					}),
				).toEqual({ status: 404, code: 'PLAYLIST_NOT_FOUND' })
			},
		)

		it.each(['alicepublic', 'aliceunlisted'])(
			'lets anyone read %s, signed in or not',
			(playlistId) => {
				expect([
					resolvePlaylist(bob, playlistId, { write: false, db }).id,
					resolvePlaylist(null, playlistId, { write: false, db }).id,
				]).toEqual([playlistId, playlistId])
			},
		)

		it.each(['alicepublic', 'aliceunlisted'])(
			'refuses a write to %s by anyone but its owner with 403',
			(playlistId) => {
				expect([
					refusal(() => {
						resolvePlaylist(bob, playlistId, { write: true, db })
					}),
					refusal(() => {
						resolvePlaylist(null, playlistId, { write: true, db })
					}),
				]).toEqual([
					{ status: 403, code: 'FORBIDDEN' },
					{ status: 403, code: 'FORBIDDEN' },
				])
			},
		)

		it('answers 404 for an id that names no playlist', () => {
			expect(
				refusal(() => {
					resolvePlaylist(alice, 'nope', { write: false, db })
				}),
			).toEqual({ status: 404, code: 'PLAYLIST_NOT_FOUND' })
		})
	})

	describe('playlistsContaining', () => {
		beforeAll(async () => {
			await videoFactory.transient({ db }).create({ id: 'aaaaaaaaaaa' })

			for (const playlistId of [
				aliceWatchLaterId,
				systemPlaylistId(alice.id, 'liked'),
				systemPlaylistId(alice.id, 'history'),
				'aliceprivate',
			]) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- Four rows.
				await playlistVideoFactory.transient({ db }).create({ playlistId, videoId: 'aaaaaaaaaaa' })
			}
		})

		it('names the system playlists by alias and a custom one by its id', () => {
			expect(playlistsContaining(alice.id, 'aaaaaaaaaaa', db).toSorted()).toEqual([
				'HL',
				'LL',
				'WL',
				'aliceprivate',
			])
		})

		it("is empty for a video in none of the user's playlists", () => {
			expect([
				playlistsContaining(bob.id, 'aaaaaaaaaaa', db),
				playlistsContaining(alice.id, 'zzzzzzzzzzz', db),
			]).toEqual([[], []])
		})
	})
})
