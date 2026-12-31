/** `PATCH` and `DELETE` of a playlist; `_index.spec.ts` covers `GET`. */

import { beforeAll, describe, expect, it } from 'bun:test'

import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { readPlaylistHead } from '#/features/library/server/playlist'
import { db } from '#/server/db'
import { systemPlaylists } from '#/server/db/schema/library'
import { toUser } from '#/server/user'
import { playlistFactory } from '#tests/factories/playlist'
import { userRowFactory } from '#tests/factories/user'
import { answer, errorOf, type Answer } from '#tests/helpers/api'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { DELETE, PATCH } from './index'

/* The handlers use the default database, which outlives a run: every row gets a fresh id. */
const suffix = crypto.randomUUID().replaceAll('-', '')

const aliceRow = await userRowFactory
	.transient({ db })
	.create({ id: suffix.slice(0, 16), username: `alice-${suffix}`, displayName: 'Alice' })

const alice = toUser(aliceRow)

const dinnerId = `dinner${suffix.slice(0, 10)}`

const secretId = `secret${suffix.slice(0, 10)}`

const doomedId = `doomed${suffix.slice(0, 10)}`

/* Exactly the documented head: the owner's user id may not ride along. */
const head = type({
	'+': 'reject',
	id: 'string',
	kind: 'null',
	title: 'string',
	description: 'string',
	privacy: 'string',
	videoCount: 'number',
	updatedAt: 'string',
	author: 'string',
	viewer: { owned: 'true', canEdit: 'true', canReorder: 'true' },
})

interface Update {
	title?: string
	description?: string
	privacy?: string
}

// oxlint-disable-next-line typescript/promise-function-async -- Returns the helper's promise as it is.
function send(handler: APIRoute, playlistId: string, body?: Update): Promise<Answer> {
	const request = new Request(`https://video.example/api/playlists/${playlistId}`, {
		method: body === undefined ? 'DELETE' : 'PATCH',
		body: body === undefined ? undefined : JSON.stringify(body),
	})

	return answer(
		handler(apiContextStub(request, { params: { playlistId }, locals: { user: alice } })),
	)
}

describe('PATCH, DELETE /api/playlists/:playlistId', () => {
	describeAuthz([
		{
			method: 'PATCH',
			path: '/api/playlists/:playlist',
			handler: PATCH,
			playlistParam: 'playlistId',
		},
		{
			method: 'DELETE',
			path: '/api/playlists/:playlist',
			handler: DELETE,
			playlistParam: 'playlistId',
		},
	])

	beforeAll(async () => {
		for (const row of systemPlaylists(alice.id)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows.
			await playlistFactory.transient({ db }).create(row)
		}

		for (const [id, title] of [
			[dinnerId, 'Dinner'],
			[secretId, 'Secret'],
			[doomedId, 'Doomed'],
		] as const) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows.
			await playlistFactory.transient({ db }).create({ id, userId: alice.id, title })
		}
	})

	describe('PATCH', () => {
		it('changes the playlist and answers it with 200, without the owner id', async () => {
			const { status, text } = await send(PATCH, secretId, { title: 'Hidden', privacy: 'unlisted' })

			expect([status, head.assert(JSON.parse(text))]).toMatchObject([
				200,
				{ id: secretId, title: 'Hidden', privacy: 'unlisted', author: 'Alice' },
			])
		})

		it('answers 409 PLAYLIST_TITLE_TAKEN for a title the user has on another playlist', async () => {
			const { status, text } = await send(PATCH, secretId, { title: 'Dinner' })

			expect([status, errorOf(text).error.code]).toEqual([409, 'PLAYLIST_TITLE_TAKEN'])
		})

		it('answers 403 for a system playlist', async () => {
			const { status, text } = await send(PATCH, 'WL', { title: 'Later' })

			expect([status, errorOf(text).error.code]).toEqual([403, 'SYSTEM_PLAYLIST'])
		})

		it('answers 400 for an unknown privacy', async () => {
			const { status } = await send(PATCH, secretId, { privacy: 'open' })

			expect(status).toBe(400)
		})
	})

	describe('DELETE', () => {
		it('deletes the playlist and answers 204 without a body', async () => {
			const { status, text } = await send(DELETE, doomedId)

			expect([status, text, readPlaylistHead(doomedId)]).toEqual([204, '', null])
		})

		it('answers 403 for a system playlist', async () => {
			const { status, text } = await send(DELETE, 'HL')

			expect([status, errorOf(text).error.code]).toEqual([403, 'SYSTEM_PLAYLIST'])
		})
	})
})
