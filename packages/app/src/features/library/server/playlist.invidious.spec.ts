import { beforeAll, describe, expect, it } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import { HttpError } from '#/server/http'
import { assertContract } from '#/server/invidious/contracts/assert'
import { invidiousPlaylistContract } from '#/server/invidious/contracts/auth-playlist'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { readPlaylistHead } from './playlist'
import { listPlaylistEntries } from './playlist-entries'
import {
	cleanTitle,
	invidiousPlaylist,
	invidiousTitleError,
	parseIndexId,
	parsePrivacy,
} from './playlist.invidious'

const { db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const mixes = await playlistFactory
	.transient({ db })
	.create({ id: 'mixes', userId: aliceRow.id, title: 'Mixes', privacy: 'public' })

describe('playlist.invidious', () => {
	beforeAll(async () => {
		await videoFactory
			.transient({ db })
			.create({ id: 'aaaaaaaaaaa', title: 'First', duration: 90, channelId: null })

		await playlistVideoFactory.transient({ db }).create({
			playlistId: mixes.id,
			videoId: 'aaaaaaaaaaa',
			rank: 'a1',
			indexId: '0123456789ABCDEF',
		})
	})

	describe('invidiousPlaylist', () => {
		it('serializes to the upstream shape, numbering the entries from the offset', () => {
			const head = readPlaylistHead(mixes.id, db)
			invariant(head, 'seeded playlist')

			const body = invidiousPlaylist(
				head,
				{ entries: listPlaylistEntries(mixes.id, {}, db).entries, offset: 100 },
				'https://local.test',
			)

			assertContract(invidiousPlaylistContract, body)

			expect(body).toMatchObject({
				playlistId: 'mixes',
				author: 'Alice',
				privacy: 'Public',
				isListed: true,
				videos: [
					{
						videoId: 'aaaaaaaaaaa',
						title: 'First',
						index: 100,
						indexId: '0123456789ABCDEF',
						lengthSeconds: 90,
					},
				],
			})

			expect(body.videos[0]?.videoThumbnails).toHaveLength(9)
		})
	})

	describe('index ids', () => {
		it('read 16 hex digits in either case as the stored uppercase id', () => {
			expect([parseIndexId('0123456789ABCDEF'), parseIndexId('0123456789abcdef')]).toEqual([
				'0123456789ABCDEF',
				'0123456789ABCDEF',
			])
		})

		it.each(['6131', '6130', '0123456789ABCDEG', '0123456789ABCDEF0', '', undefined])(
			'refuse %p, which no entry can have: a rank-based id from before is one',
			(value) => {
				expect(parseIndexId(value)).toBeNull()
			},
		)
	})

	describe('input', () => {
		it('reads a privacy in any case and strips angle brackets from a title', () => {
			expect([parsePrivacy('PUBLIC'), parsePrivacy('open'), cleanTitle('<b>Mixes</b>')]).toEqual([
				'public',
				null,
				'bMixes/b',
			])
		})
	})

	describe('invidiousTitleError', () => {
		it('answers a taken title as 400', () => {
			expect(() =>
				invidiousTitleError(new HttpError(409, 'PLAYLIST_TITLE_TAKEN', 'Taken')),
			).toThrow(expect.objectContaining({ status: 400, message: 'Taken' }))
		})

		it('rethrows every other error', () => {
			const forbidden = new HttpError(403, 'FORBIDDEN', 'Invalid user')

			expect(() => invidiousTitleError(forbidden)).toThrow(forbidden)
		})
	})
})
