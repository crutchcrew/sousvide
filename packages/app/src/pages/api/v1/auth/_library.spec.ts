import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as library from '#/features/library/server/library'
import * as playlistEntries from '#/features/library/server/playlist-entries'
import { HttpError } from '#/server/http'
import { assertContract } from '#/server/invidious/contracts/assert'
import {
	invidiousPlaylistContract,
	playlistVideoContract,
} from '#/server/invidious/contracts/auth-playlist'
import { userFactory } from '#tests/factories/user'

import { POST as markWatched } from './history/[id]'
import { DELETE as clearAll } from './history/index'
import { GET as streamNotifications, POST as subscribe } from './notifications'
import { PATCH as updatePlaylist } from './playlists/[plid]/index'
import { POST as addVideo } from './playlists/[plid]/videos/index'
import { POST as createPlaylist } from './playlists/index'

const user = userFactory.build()

const quiet = userFactory.build({ preferences: { ...user.preferences, watchHistory: false } })

interface Options {
	body?: { title?: string; privacy?: string; videoId?: string; topics?: string[] }
	who?: typeof user
	scopes?: string[]
}

function context(path: string, method: string, { body, who = user, scopes }: Options = {}) {
	const url = new URL(`https://local.test/api/v1/auth/${path}`)
	const [, id] = path.split('/')

	return {
		url,
		request: new Request(url, {
			method,
			headers: { 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
		params: { plid: id, id },
		locals: { user: who, apiToken: scopes ? { id: 't', scopes } : null },
	}
}

const head = {
	id: 'mixes',
	userId: user.id,
	kind: null,
	title: 'Mixes',
	description: '',
	privacy: 'private' as const,
	videoCount: 0,
	updatedAt: new Date(1_700_000_000_000),
	author: 'Alice',
}

const entry = {
	videoId: 'dQw4w9WgXcQ',
	rank: 'a1',
	indexId: '0123456789ABCDEF',
	title: 'First',
	channelId: 'UC0000000000000000000001',
	channelTitle: 'Channel',
	duration: 10,
	type: 'video' as const,
	views: null,
	publishedAt: null,
	scheduledAt: null,
	startedAt: null,
	membersOnly: false,
	unavailable: false,
	addedAt: new Date(255),
	updatedAt: null,
	progress: null,
}

describe('_library', () => {
	afterEach(() => {
		mock.restore()
	})

	describe('POST playlists', () => {
		it('refuses an unknown privacy with 400', async () => {
			const bad = await createPlaylist(
				context('playlists', 'POST', { body: { title: 'Mixes', privacy: 'x' } }),
				true,
			)

			expect([bad.status, await bad.json()]).toEqual([400, { error: 'Invalid privacy setting.' }])
		})

		it('creates through the command and answers the playlist with 201', async () => {
			const create = spyOn(library, 'createPlaylist').mockResolvedValue(head)

			const good = await createPlaylist(
				context('playlists', 'POST', { body: { title: 'Mixes', privacy: 'Private' } }),
				true,
			)

			assertContract(invidiousPlaylistContract, await good.clone().json())
			expect(good.status).toBe(201)
			expect(create).toHaveBeenCalledWith(user, { title: 'Mixes', privacy: 'private' })
		})

		it('answers a taken title with 400, never 409 or 500', async () => {
			spyOn(library, 'createPlaylist').mockRejectedValue(
				new HttpError(409, 'PLAYLIST_TITLE_TAKEN', 'A playlist with this title already exists.'),
			)

			const taken = await createPlaylist(
				context('playlists', 'POST', { body: { title: 'Mixes', privacy: 'Private' } }),
				true,
			)

			expect([taken.status, await taken.json()]).toEqual([
				400,
				{ error: 'A playlist with this title already exists.' },
			])
		})
	})

	describe('PATCH playlists/:plid', () => {
		it('answers a taken title with 400', async () => {
			spyOn(library, 'resolvePlaylist').mockReturnValue(head)
			spyOn(library, 'updatePlaylist').mockImplementation(() => {
				throw new HttpError(
					409,
					'PLAYLIST_TITLE_TAKEN',
					'A playlist with this title already exists.',
				)
			})

			const taken = await updatePlaylist(
				context('playlists/mixes', 'PATCH', { body: { title: 'Other' } }),
				true,
			)

			expect(taken.status).toBe(400)
		})
	})

	describe('POST playlists/:plid/videos', () => {
		it('adds through the command and returns the entry with its index and index id', async () => {
			spyOn(library, 'resolvePlaylist').mockReturnValue(head)
			spyOn(playlistEntries, 'entryIndex').mockReturnValue(2)

			const add = spyOn(library, 'addVideo').mockResolvedValue({
				playlist: head,
				entry,
				added: true,
			})

			const response = await addVideo(
				context('playlists/mixes/videos', 'POST', { body: { videoId: 'dQw4w9WgXcQ' } }),
				true,
			)

			const body: unknown = await response.json()
			assertContract(playlistVideoContract, body)
			expect([
				response.status,
				body.index,
				body.indexId,
				response.headers.get('Location'),
				add.mock.calls[0],
			]).toEqual([
				201,
				2,
				'0123456789ABCDEF',
				'https://local.test/api/v1/auth/playlists/mixes/videos/0123456789ABCDEF',
				[user, { playlistId: 'mixes', videoId: 'dQw4w9WgXcQ' }],
			])
		})
	})

	describe('history', () => {
		it('records a watch through the HL playlist command', async () => {
			const add = spyOn(library, 'addVideo').mockResolvedValue({
				playlist: head,
				entry,
				added: true,
			})

			const watched = await markWatched(context('history/dQw4w9WgXcQ', 'POST'), true)

			expect([watched.status, add.mock.calls[0]]).toEqual([
				204,
				[user, { playlistId: 'HL', videoId: 'dQw4w9WgXcQ' }],
			])
		})

		it('answers 409 while watch history is off', async () => {
			spyOn(library, 'addVideo').mockRejectedValue(
				new HttpError(409, 'WATCH_HISTORY_OFF', 'Watch history is disabled in preferences.'),
			)

			const disabled = await markWatched(
				context('history/dQw4w9WgXcQ', 'POST', { who: quiet }),
				true,
			)

			expect([disabled.status, await disabled.json()]).toEqual([
				409,
				{ error: 'Watch history is disabled in preferences.' },
			])
		})

		it('answers 400 for an invalid video id', async () => {
			const bad = await markWatched(context('history/short', 'POST'), true)

			expect(bad.status).toBe(400)
		})

		it('clears through the HL playlist command, and refuses a read-only token', async () => {
			const clear = spyOn(library, 'clearPlaylist').mockReturnValue({ playlist: head })
			const cleared = await clearAll(context('history', 'DELETE'), true)

			const readOnly = await clearAll(
				context('history', 'DELETE', { scopes: ['GET:history*'] }),
				true,
			)

			expect([cleared.status, readOnly.status, clear.mock.calls]).toEqual([
				204,
				403,
				[[user, 'HL']],
			])
		})
	})

	it('notification subscription is accepted and the stream stays unimplemented', async () => {
		const post = await subscribe(
			context('notifications', 'POST', { body: { topics: ['x'] } }),
			true,
		)

		const stream = await streamNotifications(context('notifications', 'GET'), true)
		expect([post.status, stream.status]).toEqual([204, 404])
	})
})
