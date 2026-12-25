import { describe, expect, it, mock } from 'bun:test'

import { YT, type Actions, type ApiResponse } from 'youtubei.js'

import { playlistsTable, systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { youtubePlaylistFactory } from '#tests/factories/playlist'
import { userRowFactory } from '#tests/factories/user'
import {
	continuationResponse,
	deniedPlaylistResponse,
	playlistResponse,
} from '#tests/factories/youtube-playlist-response'
import { createTestDb } from '#tests/setup/db'

import { loadPlaylistPage } from './playlist-page'

describe('loadPlaylistPage', () => {
	const { db } = createTestDb()

	/** YouTube with a playlist of 250 videos, until `withdraw`: from then on it is private. */
	function youtubeWithPlaylist(answer = playlistResponse()) {
		// SAFETY: only a request would use it, and the loaders below make none.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
		const actions = {} as Actions
		let current = answer

		function parse(data: ApiResponse['data']): YT.Playlist {
			return new YT.Playlist(actions, { success: true, status_code: 200, data })
		}

		return {
			deps: {
				db,
				fetchPlaylist: mock(async () => parse(current)),
				// Goes on answering after `withdraw`: a token must not be enough.
				fetchContinuation: mock(async (token: string) => parse(continuationResponse(token))),
			},
			withdraw() {
				current = deniedPlaylistResponse()
			},
		}
	}

	async function openYoutube(
		cursor: string | null,
		{ deps }: ReturnType<typeof youtubeWithPlaylist>,
	): Promise<{ ids: string[]; cursor: string | null }> {
		const page = await loadPlaylistPage(null, 'PLlong', cursor, deps)

		if (page.kind !== 'youtube') {
			throw new Error(`expected the playlist, got ${JSON.stringify(page)}`)
		}

		return {
			ids: page.videos.map((video) => video.id),
			cursor: new URLSearchParams(page.olderSearch ?? '').get('cursor'),
		}
	}

	it('loads Favorites from YouTube rather than the local library', async () => {
		const fetchPlaylist = mock().mockResolvedValue(
			youtubePlaylistFactory.transient({ title: 'Favorites' }).build(),
		)

		const id = 'FLBJycsmduvYEL83R_U4JriQ'
		expect(await loadPlaylistPage(null, id, null, { db, fetchPlaylist })).toMatchObject({
			kind: 'youtube',
			header: { title: 'Favorites' },
		})
		expect(fetchPlaylist).toHaveBeenCalledWith(id)
	})

	describe('with a YouTube playlist', () => {
		it('pages to its last video with the cursor of each page', async () => {
			const youtube = youtubeWithPlaylist()
			const first = await openYoutube(null, youtube)
			const second = await openYoutube(first.cursor, youtube)
			const third = await openYoutube(second.cursor, youtube)

			// The 150th can't be played.
			expect([first, second, third].map(({ ids }) => ids.length)).toEqual([100, 99, 50])
			expect(second.ids[0]).toBe('tube000101A')
			expect(third.ids.at(-1)).toBe('tube000250A')
			expect(third.cursor).toBeNull()
		})

		it('shows none of its pages once YouTube says it is private or gone', async () => {
			const youtube = youtubeWithPlaylist()
			const { cursor } = await openYoutube(null, youtube)

			await openYoutube(cursor, youtube)
			youtube.withdraw()

			const denied = { kind: 'status', status: 404 } as const

			expect(await loadPlaylistPage(null, 'PLlong', null, youtube.deps)).toEqual(denied)
			expect(await loadPlaylistPage(null, 'PLlong', cursor, youtube.deps)).toEqual(denied)
		})

		it('takes a refusal that comes after another alert, whatever else the answer holds', async () => {
			const { deps } = youtubeWithPlaylist({
				...playlistResponse(),
				alerts: [
					{
						alertRenderer: { type: 'INFO', text: { simpleText: 'Unavailable videos are hidden' } },
					},
					...(deniedPlaylistResponse().alerts ?? []),
				],
			})

			expect(await loadPlaylistPage(null, 'PLlong', null, deps)).toEqual({
				kind: 'status',
				status: 404,
			})
		})

		it('refuses a cursor that pairs it with the token of another playlist', async () => {
			const youtube = youtubeWithPlaylist()
			const other = await loadPlaylistPage(null, 'PLother', null, youtube.deps)

			const { searchParams } = new URL(
				`http://localhost/${other.kind === 'youtube' ? other.olderSearch : ''}`,
			)

			// As anyone can: a cursor is readable, and names its list in plain text.
			const forged = new TextDecoder()
				.decode(
					Uint8Array.fromBase64((searchParams.get('cursor') ?? '').slice('sv1.'.length), {
						alphabet: 'base64url',
					}),
				)
				.replace('PLother', 'PLlong')

			const cursor = `sv1.${new TextEncoder().encode(forged).toBase64({ alphabet: 'base64url', omitPadding: true })}`

			expect(forged).toContain('PLlong')
			expect(await loadPlaylistPage(null, 'PLlong', cursor, youtube.deps)).toEqual({
				kind: 'status',
				status: 400,
			})
			expect(youtube.deps.fetchContinuation).not.toHaveBeenCalled()
		})

		it('answers 400 for a malformed cursor and for one of another playlist', async () => {
			const youtube = youtubeWithPlaylist()
			const { cursor } = await openYoutube(null, youtube)
			const malformed = { kind: 'status', status: 400 } as const

			expect(await loadPlaylistPage(null, 'PLlong', 'abc', youtube.deps)).toEqual(malformed)
			expect(await loadPlaylistPage(null, 'PLother', cursor, youtube.deps)).toEqual(malformed)
		})
	})

	describe('with a built-in playlist', () => {
		it('resolves a bare prefix to the viewer’s own playlist', async () => {
			const aliceUser = await userRowFactory.transient({ db }).create()
			db.insert(playlistsTable).values(systemPlaylists(aliceUser.id)).run()

			const page = await loadPlaylistPage(aliceUser, 'WL', null, { db })

			expect(page).toMatchObject({
				kind: 'local',
				id: systemPlaylistId(aliceUser.id, 'watch_later'),
				title: 'Watch later',
				olderSearch: null,
			})
		})

		it('asks a signed-out viewer to sign in', async () => {
			const page = await loadPlaylistPage(null, 'LL', null, { db })

			expect(page).toEqual({ kind: 'signin' })
		})

		it('returns 404 for another user’s full id', async () => {
			const aliceUser = await userRowFactory.transient({ db }).create()
			const bobUser = await userRowFactory.transient({ db }).create()
			db.insert(playlistsTable).values(systemPlaylists(bobUser.id)).run()

			const page = await loadPlaylistPage(aliceUser, systemPlaylistId(bobUser.id, 'liked'), null, {
				db,
			})

			expect(page).toEqual({ kind: 'status', status: 404 })
		})
	})
})
