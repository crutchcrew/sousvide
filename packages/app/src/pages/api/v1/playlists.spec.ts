import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as playlistModule from '#/features/library/server/playlist'
import * as playlistEntries from '#/features/library/server/playlist-entries'
import { PlaylistNotFoundError } from '#/features/library/server/youtube-playlist'
import * as documentModule from '#/features/library/server/youtube-playlist-document'
import { assertContract } from '#/server/invidious/contracts/assert'
import { playlistContract } from '#/server/invidious/contracts/playlist'
import { userFactory } from '#tests/factories/user'

import { GET as playlist } from './playlists/[plid]'

function context(plid: string, query = '') {
	const request = new Request(`https://sousvide.test/api/v1/playlists/${plid}${query}`)

	return { request, url: new URL(request.url), params: { plid }, locals: { user: null } }
}

const document = {
	id: 'PLroute',
	title: 'Route list',
	author: 'Chef',
	authorId: 'UCchef0000000000000000',
	authorImage: '/img/usr/avatar',
	subtitle: null,
	description: 'About',
	descriptionHtml: 'About',
	thumbnail: '/img/abcdefghijk/hqdefault.jpg',
	videoCount: 1,
	viewCount: 5,
	updated: 1_700_000_000,
	videos: [
		{
			id: 'abcdefghijk',
			title: 'One',
			type: 'video' as const,
			duration: 61,
			views: 0,
			publishedAt: null,
			scheduledAt: null,
			startedAt: null,
			membersOnly: false,
			channel: { id: 'UCchef0000000000000000', handle: null, displayName: 'Chef', avatarUrl: null },
			index: 0,
		},
	],
}

const aliceUser = userFactory.build()

const mixesHead = {
	id: 'alicemixes000001',
	userId: aliceUser.id,
	kind: null,
	title: 'Mixes',
	description: '',
	privacy: 'private' as const,
	videoCount: 0,
	updatedAt: new Date(1_700_000_000_000),
	author: 'Alice',
}

const privateIds = [mixesHead.id, `HL${aliceUser.id}`, `LL${aliceUser.id}`, `WL${aliceUser.id}`]

const anonymous = privateIds.map(() => ({
	status: 404,
	body: { error: 'Playlist does not exist.' },
}))

const served = privateIds.map((playlistId) => ({ status: 200, body: { playlistId } }))

/** The four private playlists as a credential of Alice reads them: `scopes` is the API token's, null for a cookie or Basic. */
async function readPrivate(scopes: string[] | null, user: typeof aliceUser | null = aliceUser) {
	const locals = { user, apiToken: scopes && { id: 'token', scopes } }

	const responses = await Promise.all(
		privateIds.map(async (plid) => {
			const response = await playlist({ ...context(plid), locals }, true, true)

			return { status: response.status, body: await response.json() }
		}),
	)

	return responses
}

describe('playlists', () => {
	afterEach(() => {
		mock.restore()
	})

	it('serves a contract-valid playlist and maps page, index and channel ids', async () => {
		const load = spyOn(documentModule, 'getYoutubePlaylistDocument').mockResolvedValue(document)
		const response = await playlist(context('PLroute', '?page=3'), true, true)
		const body = await response.json()
		await playlist(context('PLroute', '?index=7&page=3&continuation=abc'), true, true)
		await playlist(context('UCchef', '?page=x'), true, true)

		assertContract(playlistContract, body)
		expect({ status: response.status, calls: load.mock.calls }).toEqual({
			status: 200,
			calls: [
				['PLroute', { offset: 200, continuation: null }],
				['PLroute', { offset: 7, continuation: 'abc' }],
				['UUchef', { offset: 0, continuation: null }],
			],
		})
		expect(body).toMatchObject({
			playlistId: 'PLroute',
			authorUrl: '/channel/UCchef0000000000000000',
			isListed: true,
			videos: [{ videoId: 'abcdefghijk', index: 0, lengthSeconds: 61, liveNow: false }],
		})
	})

	it('returns upstream errors for mixes, missing playlists and the access gates', async () => {
		spyOn(documentModule, 'getYoutubePlaylistDocument').mockRejectedValue(
			new PlaylistNotFoundError('PLgone'),
		)

		const results = await Promise.all([
			playlist(context('RDmix'), true, true),
			playlist(context('PLgone'), true, true),
			playlist(context('PLgone'), false, true),
			playlist(context('PLgone'), true, false),
		])

		expect(
			await Promise.all(
				results.map(async (res) => ({ status: res.status, body: await res.json() })),
			),
		).toEqual([
			{ status: 404, body: { error: 'Playlist does not exist.' } },
			{ status: 404, body: { error: 'Playlist does not exist.' } },
			{ status: 404, body: { error: 'Not found' } },
			{ status: 403, body: { error: 'Sign in required' } },
		])
	})

	describe('for a private library playlist', () => {
		beforeEach(() => {
			spyOn(playlistModule, 'readPlaylistHead').mockImplementation((id) =>
				privateIds.includes(id) ? { ...mixesHead, id } : null,
			)
			spyOn(playlistEntries, 'listPlaylistEntries').mockReturnValue({
				entries: [],
				nextCursor: null,
			})
		})

		it('answers an anonymous caller 404', async () => {
			expect(await readPrivate(null, null)).toEqual(anonymous)
		})

		it.each([[['GET:subscriptions']], [['POST:playlists*', 'GET:history']], [[]]])(
			'answers a token scoped to %j what an anonymous caller gets',
			async (scopes) => {
				expect(await readPrivate(scopes)).toEqual(anonymous)
			},
		)

		it.each([[[':*']], [['GET:playlists*']], [['GET:subscriptions', ':playlists/*']]])(
			'serves the owner through a token scoped to %j',
			async (scopes) => {
				expect(await readPrivate(scopes)).toMatchObject(served)
			},
		)

		it('serves the owner through a cookie session or Basic, which carry no token', async () => {
			expect(await readPrivate(null)).toMatchObject(served)
		})

		it('serves a token scoped to one playlist only that playlist', async () => {
			expect(await readPrivate([`GET:playlists/${mixesHead.id}`])).toMatchObject([
				served[0],
				...anonymous.slice(1),
			])
		})
	})
})
