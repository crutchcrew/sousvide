/** `GET` of a library playlist; `_index.youtube.spec.ts` and `_index.write.spec.ts` cover the rest of the route. */

import { beforeAll, describe, expect, it } from 'bun:test'

import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { db } from '#/server/db'
import { systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { toUser, type User } from '#/server/user'
import { channelFactory } from '#tests/factories/channel'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { answer, errorOf, type Answer } from '#tests/helpers/api'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './index'

const RAW_HOSTS = /ggpht\.com|ytimg\.com|googleusercontent\.com|\/img\//u

/* The handlers use the default database, which outlives a run: every row gets a fresh id. */
const suffix = crypto.randomUUID().replaceAll('-', '')

const aliceRow = await userRowFactory
	.transient({ db })
	.create({ id: suffix.slice(0, 16), username: `alice-${suffix}`, displayName: 'Alice' })

const bobRow = await userRowFactory
	.transient({ db })
	.create({ id: suffix.slice(16, 32), username: `bob-${suffix}` })

const alice = toUser(aliceRow)

const bob = toUser(bobRow)

const dinnerId = `dinner${suffix.slice(0, 10)}`

const secretId = `secret${suffix.slice(0, 10)}`

const longId = `long${suffix.slice(0, 12)}`

/* A video id ends in one of 16 characters (`lib/video-query.ts`); `A` is one. */
const dinnerVideoId = `d${suffix.slice(0, 9)}A`

const entry = type({
	'+': 'reject',
	videoId: 'string',
	addedAt: 'string',
	progress: 'number | null',
	title: 'string | null',
	channelId: 'string | null',
	channelTitle: 'string | null',
	duration: 'number | null',
	views: 'number | null',
	type: 'string',
	publishedAt: 'string | null',
	scheduledAt: 'string | null',
	startedAt: 'string | null',
	membersOnly: 'boolean',
	unavailable: 'boolean',
	updatedAt: 'string | null',
	thumbnailUrl: 'string',
})

/* Exactly the documented fields: no rank, position, index or user id may ride along. */
const libraryDocument = type({
	'+': 'reject',
	id: 'string',
	kind: '"watch_later" | "liked" | "history" | null',
	title: 'string',
	description: 'string',
	privacy: '"public" | "unlisted" | "private"',
	videoCount: 'number',
	updatedAt: 'string',
	author: 'string',
	viewer: type({
		'+': 'reject',
		owned: 'boolean',
		canEdit: 'boolean',
		canReorder: 'boolean',
	}).or('null'),
	videos: entry.array(),
	nextCursor: 'string | null',
})

const getPlaylist: APIRoute = GET

// oxlint-disable-next-line typescript/promise-function-async -- Returns the helper's promise as it is.
function get(
	playlistId: string,
	{ user = null, query = '' }: { user?: User | null; query?: string } = {},
): Promise<Answer> {
	const request = new Request(`https://video.example/api/playlists/${playlistId}${query}`)

	return answer(getPlaylist(apiContextStub(request, { params: { playlistId }, locals: { user } })))
}

function documentOf(text: string) {
	return libraryDocument.assert(JSON.parse(text))
}

describe('GET /api/playlists/:playlistId for a library playlist', () => {
	beforeAll(async () => {
		for (const row of [...systemPlaylists(alice.id), ...systemPlaylists(bob.id)]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Six rows.
			await playlistFactory.transient({ db }).create(row)
		}

		await playlistFactory.transient({ db }).create({
			id: dinnerId,
			userId: alice.id,
			privacy: 'public',
			title: 'Dinner',
			description: 'Weeknights',
		})

		await playlistFactory
			.transient({ db })
			.create({ id: secretId, userId: alice.id, title: 'Secret' })
		await playlistFactory.transient({ db }).create({ id: longId, userId: alice.id, title: 'Long' })

		const dinnerChannel = await channelFactory.transient({ db }).create({
			id: `UC${suffix.slice(0, 22)}`,
			title: 'Chef Anna',
			avatarUrl: 'https://yt3.ggpht.com/alice=s88-c-k-c0x00ffffff-no-rj',
		})

		await videoFactory.transient({ db }).create({
			id: dinnerVideoId,
			title: 'Pasta carbonara',
			channelId: dinnerChannel.id,
			duration: 600,
		})

		await playlistVideoFactory
			.transient({ db })
			.create({ playlistId: dinnerId, videoId: dinnerVideoId })

		// Bob watched half of it: his progress shows on Alice's public playlist, for him only.
		await playlistVideoFactory.transient({ db }).create({
			playlistId: systemPlaylistId(bob.id, 'history'),
			videoId: dinnerVideoId,
			progress: 300,
		})

		// 101 videos, one more than a page; the last created is on top.
		for (let index = 0; index < 101; index += 1) {
			const id = `L${suffix.slice(0, 6)}${`${index}`.padStart(3, '0')}A`

			// oxlint-disable-next-line eslint/no-await-in-loop -- Each row ranks above the one before.
			await videoFactory.transient({ db }).create({ id, title: index === 0 ? 'Garden tour' : null })
			// oxlint-disable-next-line eslint/no-await-in-loop
			await playlistVideoFactory.transient({ db }).create({ playlistId: longId, videoId: id })
		}
	})

	describe('document', () => {
		it('answers the head and its entries, with signed thumbnails and no rank', async () => {
			const { headers, text } = await get(dinnerId)
			const body = documentOf(text)

			expect(body).toMatchObject({
				id: dinnerId,
				kind: null,
				title: 'Dinner',
				description: 'Weeknights',
				privacy: 'public',
				videoCount: 1,
				author: 'Alice',
				videos: [
					{
						videoId: dinnerVideoId,
						title: 'Pasta carbonara',
						channelTitle: 'Chef Anna',
						progress: null,
					},
				],
				nextCursor: null,
			})
			expect(body.videos[0]?.thumbnailUrl).toMatch(
				new RegExp(`^https://video\\.example/vi/${dinnerVideoId}/hqdefault\\.jpg\\?`, 'u'),
			)
			expect([RAW_HOSTS.test(text), headers.get('Cache-Control')]).toEqual([false, 'no-store'])
		})

		it("shows a signed-in reader their own history progress on someone else's playlist", async () => {
			const { text } = await get(dinnerId, { user: bob })

			expect(documentOf(text).videos).toMatchObject([{ videoId: dinnerVideoId, progress: 300 }])
		})
	})

	describe('system playlists', () => {
		it.each([
			['WL', 'watch_later'],
			['LL', 'liked'],
			['HL', 'history'],
		] as const)(
			"answers the caller's own %s by its alias, never their user id",
			async (alias, kind) => {
				const { status, text } = await get(alias, { user: alice })

				expect([status, documentOf(text), text.includes(alice.id)]).toMatchObject([
					200,
					{ id: alias, kind },
					false,
				])
			},
		)

		it("answers the alias for the raw id of the caller's own system playlist too", async () => {
			const { text } = await get(systemPlaylistId(alice.id, 'watch_later'), { user: alice })

			expect(documentOf(text)).toMatchObject({ id: 'WL', kind: 'watch_later' })
		})

		it('asks an anonymous caller of an alias to sign in', async () => {
			const { status, text } = await get('WL')

			expect([status, errorOf(text)]).toMatchObject([401, { error: { code: 'UNAUTHENTICATED' } }])
		})
	})

	describe('viewer', () => {
		const all = { owned: true, canEdit: true, canReorder: true }
		const none = { owned: false, canEdit: false, canReorder: false }

		it.each([
			['the owner of a playlist', [dinnerId, alice], all],
			['the owner of Watch later', ['WL', alice], { ...all, canEdit: false }],
			['the owner of Liked videos', ['LL', alice], { ...all, canEdit: false }],
			['the owner of History', ['HL', alice], { ...none, owned: true }],
			["a reader of someone else's playlist", [dinnerId, bob], none],
			['an anonymous reader', [dinnerId, null], null],
		] as const)('tells %s what they may do', async (_, [playlistId, user], viewer) => {
			const { text } = await get(playlistId, { user })

			expect(documentOf(text).viewer).toEqual(viewer)
		})
	})

	describe('visibility', () => {
		it.each([
			['a private playlist', secretId],
			['a raw system playlist id', systemPlaylistId(alice.id, 'history')],
		])("hides another user's %s as a 404", async (_, playlistId) => {
			const { status, text } = await get(playlistId, { user: bob })

			expect([status, errorOf(text)]).toMatchObject([
				404,
				{ error: { code: 'PLAYLIST_NOT_FOUND' } },
			])
		})
	})

	describe('paging', () => {
		it('lists 100 videos a page and pages on with nextCursor, null on the last page', async () => {
			const opening = await get(longId, { user: alice })
			const first = documentOf(opening.text)
			const next = await get(longId, { user: alice, query: `?cursor=${first.nextCursor ?? ''}` })
			const second = documentOf(next.text)

			expect([
				first.videos.length,
				second.videos.map((video) => video.title),
				second.nextCursor,
			]).toEqual([100, ['Garden tour'], null])
		})

		it('keeps the entries whose title holds every word of q', async () => {
			const { text } = await get(longId, { user: alice, query: '?q=garden%20TOUR' })

			expect(documentOf(text).videos).toMatchObject([{ title: 'Garden tour' }])
		})

		it.each([
			['INVALID_QUERY', `?q=${'x'.repeat(201)}`],
			['INVALID_CURSOR', '?cursor=abc'],
			['INVALID_CURSOR', '?cursor=1700000000000'],
			['INVALID_CURSOR', '?cursor='],
		])('answers 400 %s for %s', async (code, query) => {
			const { status, text } = await get(longId, { user: alice, query })

			expect([status, errorOf(text)]).toMatchObject([400, { error: { code } }])
		})
	})
})
