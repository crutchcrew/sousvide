import { afterEach, beforeAll, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'
import type { APIRoute } from 'astro'

import * as youtubePlaylist from '#/features/library/server/youtube-playlist'
import { db } from '#/server/db'
import { systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { toUser } from '#/server/user'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { GET, POST } from './index'

/* The handlers use the default database, which outlives a run: every row gets a fresh id. */
const suffix = crypto.randomUUID().replaceAll('-', '')

const aliceRow = await userRowFactory
	.transient({ db })
	.create({ id: suffix.slice(0, 16), username: `alice-${suffix}`, displayName: 'Alice' })

const alice = toUser(aliceRow)

/* A video id ends in one of 16 characters (`lib/video-query.ts`); `A` is one. */
const [newerVideoId, olderVideoId] = [`n${suffix.slice(0, 9)}A`, `o${suffix.slice(0, 9)}A`]

const row = type({
	'+': 'reject',
	id: 'string',
	kind: '"watch_later" | "liked" | "history" | null',
	title: 'string',
	videoCount: 'number',
	updatedAt: 'string',
	privacy: '"public" | "unlisted" | "private"',
	firstVideoId: 'string | null',
	thumbnailUrl: 'string | null',
	'contains?': 'boolean',
	'videos?': type({ videoId: 'string', thumbnailUrl: 'string', addedAt: 'string' }).array(),
})

const listDocument = type({ '+': 'reject', playlists: row.array() })

function send(handler: APIRoute, request: Request): Promise<Response> | Response {
	return handler(apiContextStub(request, { locals: { user: alice } }))
}

async function list(query = ''): Promise<{ response: Response; text: string }> {
	const response = await send(GET, new Request(`https://video.example/api/playlists${query}`))

	return { response, text: await response.text() }
}

interface CreateBody {
	title?: string
	description?: string
	privacy?: string
	source?: string
}

async function create(
	body: CreateBody,
): Promise<{ status: number; body: unknown; location: string | null }> {
	const response = await send(
		POST,
		new Request('https://video.example/api/playlists', {
			method: 'POST',
			body: JSON.stringify(body),
		}),
	)

	return {
		status: response.status,
		body: await response.json(),
		location: response.headers.get('Location'),
	}
}

function playlistsOf(text: string) {
	return listDocument.assert(JSON.parse(text)).playlists
}

describe('GET, POST /api/playlists', () => {
	describeAuthz([
		{ method: 'GET', path: '/api/playlists', handler: GET },
		{ method: 'POST', path: '/api/playlists', handler: POST },
	])

	beforeAll(async () => {
		// The list is oldest first: a user's system playlists exist before any they make.
		const rows = [
			...systemPlaylists(alice.id),
			{ id: `filled${suffix.slice(0, 10)}`, userId: alice.id, title: 'Filled' },
			{ id: `empty${suffix.slice(0, 11)}`, userId: alice.id, title: 'Empty' },
		]

		for (const [index, playlist] of rows.entries()) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Five rows, seeded in order.
			await playlistFactory.transient({ db }).create({ ...playlist, createdAt: new Date(index) })
		}

		await videoFactory.transient({ db }).create({ id: newerVideoId })
		await videoFactory.transient({ db }).create({ id: olderVideoId })

		// Watch later holds both; the older add was moved to the top by hand.
		for (const [videoId, rank, addedAt] of [
			[newerVideoId, 'a2', 2000],
			[olderVideoId, 'a1', 1000],
		] as const) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Two rows.
			await playlistVideoFactory.transient({ db }).create({
				playlistId: systemPlaylistId(alice.id, 'watch_later'),
				videoId,
				rank,
				addedAt: new Date(addedAt),
			})
		}

		await playlistVideoFactory
			.transient({ db })
			.create({ playlistId: `filled${suffix.slice(0, 10)}`, videoId: newerVideoId })
	})

	describe('GET', () => {
		it('lists the system playlists by alias, history included, and the custom ones by id', async () => {
			const { text } = await list()

			expect(
				playlistsOf(text).map(({ id, kind, videoCount }) => ({ id, kind, videoCount })),
			).toEqual([
				{ id: 'WL', kind: 'watch_later', videoCount: 2 },
				{ id: 'LL', kind: 'liked', videoCount: 0 },
				{ id: 'HL', kind: 'history', videoCount: 0 },
				{ id: `filled${suffix.slice(0, 10)}`, kind: null, videoCount: 1 },
				{ id: `empty${suffix.slice(0, 11)}`, kind: null, videoCount: 0 },
			])
		})

		it('is not cached, and carries neither the user id nor a raw host or /img/ URL', async () => {
			const { response, text } = await list('?items=2')

			expect([
				response.headers.get('Cache-Control'),
				text.includes(alice.id),
				/ggpht\.com|ytimg\.com|\/img\//u.test(text),
			]).toEqual(['no-store', false, false])
		})

		it('signs the cover of the top video, and gives an empty playlist none', async () => {
			const { text } = await list()
			const [watchLater, liked] = playlistsOf(text)

			expect(watchLater.thumbnailUrl).toMatch(
				new RegExp(
					`^https://video\\.example/vi/${olderVideoId}/hqdefault\\.jpg\\?sve=\\d+&sigh=`,
					'u',
				),
			)
			expect([watchLater.firstVideoId, liked.thumbnailUrl]).toEqual([olderVideoId, null])
		})

		describe('with contains', () => {
			it('says for each playlist whether it holds the video', async () => {
				const { text } = await list(`?contains=${newerVideoId}`)

				expect(playlistsOf(text).map((playlist) => playlist.contains)).toEqual([
					true,
					false,
					false,
					true,
					false,
				])
			})

			it('answers 400 INVALID_VIDEO_ID for anything but a video id', async () => {
				const { response, text } = await list('?contains=nope')

				expect([response.status, JSON.parse(text)]).toEqual([
					400,
					{ error: { code: 'INVALID_VIDEO_ID', message: 'Invalid video id' } },
				])
			})
		})

		describe('with items', () => {
			it('lists the first videos of each playlist, without their rank', async () => {
				const { text } = await list('?items=1')

				expect([
					playlistsOf(text).map((playlist) => playlist.videos?.length),
					text.includes('"rank"'),
				]).toEqual([[1, 0, 0, 1, 0], false])
			})

			it('lists Watch later by when videos were added, whatever its manual order', async () => {
				const { text } = await list('?items=2')

				expect(playlistsOf(text)[0]?.videos?.map((video) => video.videoId)).toEqual([
					newerVideoId,
					olderVideoId,
				])
			})

			it('previews only the most recent Watch later add for items=1', async () => {
				const { text } = await list('?items=1')

				expect(playlistsOf(text)[0]?.videos?.map((video) => video.videoId)).toEqual([newerVideoId])
			})

			it.each(['0', '21', 'abc', '1.5', ''])('answers 400 for items=%s', async (items) => {
				const { response } = await list(`?items=${items}`)

				expect(response.status).toBe(400)
			})
		})
	})

	describe('POST', () => {
		afterEach(() => {
			mock.restore()
		})

		it('creates a playlist and answers 201 with it and its Location', async () => {
			const created = await create({ title: 'Road trip', description: 'For the drive' })

			expect(created).toMatchObject({
				status: 201,
				body: {
					kind: null,
					title: 'Road trip',
					description: 'For the drive',
					privacy: 'private',
					videoCount: 0,
					author: 'Alice',
				},
			})
			expect(created.location).toMatch(/^\/api\/playlists\/[a-z0-9]{16}$/u)
			expect(created.body).not.toHaveProperty('userId')
		})

		it('answers 409 PLAYLIST_TITLE_TAKEN for a title the user has, never 500', async () => {
			expect(await create({ title: 'Filled' })).toMatchObject({
				status: 409,
				body: {
					error: {
						code: 'PLAYLIST_TITLE_TAKEN',
						message: 'A playlist with this title already exists.',
					},
				},
			})
		})

		it('answers 400 without a title or a source', async () => {
			expect(await create({ privacy: 'public' })).toMatchObject({
				status: 400,
				body: { error: { code: 'INVALID_TITLE' } },
			})
		})

		it('copies a YouTube playlist twice: the second copy is "Title (2)"', async () => {
			spyOn(youtubePlaylist, 'listYoutubePlaylistVideoIds').mockResolvedValue({
				title: `Space ${suffix}`,
				videoIds: [newerVideoId, olderVideoId],
			})

			const first = await create({ source: 'PLspace0000000001' })
			const second = await create({ source: 'PLspace0000000001' })

			expect([first, second]).toMatchObject([
				{ status: 201, body: { title: `Space ${suffix}`, videoCount: 2 } },
				{ status: 201, body: { title: `Space ${suffix} (2)`, videoCount: 2 } },
			])
		})
	})
})
