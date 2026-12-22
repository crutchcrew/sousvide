import { afterAll, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { and, eq } from 'drizzle-orm'

import { record, rows } from '#/features/import/server/formats/common'
import { db } from '#/server/db'
import { playlistsTable, playlistVideosTable, systemPlaylistId } from '#/server/db/schema/library'
import { usersTable } from '#/server/db/schema/users'
import type { User } from '#/server/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { ask, confirm, events, newUser } from '../imports/_fixtures'
import * as warm from '../imports/_warm'
import { fill, seed, stored } from './_fixtures'
import { GET as handler } from './sousvide'

const ALL = 'subscriptions,playlists,history,watchLater,liked,dislikes,hiddenChannels,hiddenVideos'

async function download(user: User): Promise<Response> {
	const request = new Request('http://localhost/api/exports/sousvide')
	const response = await handler(apiContextStub(request, { locals: { user } }))

	return response
}

async function downloadText(user: User): Promise<string> {
	const response = await download(user)

	return response.text()
}

function videoId(prefix: string, n: number): string {
	return prefix + `${n}`.padStart(11 - prefix.length, '0')
}

describe('GET /api/exports/sousvide', () => {
	let warming: Mock<typeof warm.warmAfterImport>

	beforeAll(() => {
		/* Warming fetches from YouTube; none of these tests is about that. */
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
	})

	afterAll(() => {
		warming.mockRestore()
	})

	describeAuthz([{ method: 'GET', path: '/api/exports/sousvide', handler }])

	it('restores the same library in another account, and changes nothing the second time', async () => {
		const [owner, other] = await Promise.all([newUser(), newUser()])
		seed(owner.id)

		const backup = await downloadText(owner)
		const asked = await ask(backup, other)
		const preview = await asked.json()

		expect(preview).toMatchObject({
			format: 'sousvide',
			counts: {
				subscriptions: 1,
				playlists: 4,
				history: 4,
				watchLater: 2,
				liked: 2,
				dislikes: 1,
				hiddenChannels: 1,
				hiddenVideos: 1,
			},
			errors: [],
		})

		const [first] = await events(await confirm({ body: backup, user: other, types: ALL }))
		const restored = stored(other.id)

		expect(first).toMatchObject({ type: 'result', result: { existing: 0, skipped: 0 } })
		expect(restored).toEqual(stored(owner.id))
		expect(restored.playlists.map(({ videos }) => videos.length)).toEqual([3, 3, 3, 0])

		const [second] = await events(await confirm({ body: backup, user: other, types: ALL }))

		expect(second).toMatchObject({ type: 'result', result: { added: 0, skipped: 0 } })
		expect(stored(other.id)).toEqual(restored)
	})

	it('downloads as a dated file that no cache keeps', async () => {
		const response = await download(await newUser())
		const body = await response.json()

		expect(response.status).toBe(200)
		expect(response.headers.get('Content-Type')).toBe('application/json')
		expect(response.headers.get('Cache-Control')).toBe('no-store')
		expect(response.headers.get('Content-Disposition')).toMatch(
			/^attachment; filename="sousvide-backup-\d{4}-\d{2}-\d{2}\.json"$/u,
		)
		expect(body).toMatchObject({ format: 'sousvide-backup', version: 1, history: [] })
	})

	it("holds nothing of the account and nothing of another user's library", async () => {
		const [owner, other] = await Promise.all([newUser(), newUser()])
		const passwordHash = 'hash-that-must-not-leave'
		db.update(usersTable).set({ passwordHash }).where(eq(usersTable.id, owner.id)).run()
		db.insert(playlistsTable).values({ userId: other.id, title: 'Someone else’s' }).run()
		seed(owner.id)

		const backup = await downloadText(owner)

		const document = record(JSON.parse(backup))

		expect(Object.keys(document)).toEqual([
			'format',
			'version',
			'exportedAt',
			'subscriptions',
			'playlists',
			'watchLater',
			'liked',
			'dislikes',
			'history',
			'hiddenChannels',
			'hiddenVideos',
		])

		for (const secret of [owner.id, owner.username, passwordHash, 'Someone else’s']) {
			expect(backup).not.toContain(secret)
		}
	})

	it('streams a long history in pieces, and keeps a video watched during the download', async () => {
		const user = await newUser()
		const historyId = systemPlaylistId(user.id, 'history')
		const ids = Array.from({ length: 2500 }, (_, n) => videoId('long', n))
		fill(
			historyId,
			ids.map((id, n) => ({ id, at: 10_000 - n })),
		)

		const response = await download(user)
		const decoder = new TextDecoder()
		const pieces: string[] = []

		for await (const bytes of response.body ?? []) {
			const piece = decoder.decode(bytes)
			pieces.push(piece)

			// The first page is out: the last video moves to the top of the history.
			if (piece.includes(ids[0])) {
				db.update(playlistVideosTable)
					.set({ rank: 'Zz', addedAt: new Date(20_000) })
					.where(
						and(
							eq(playlistVideosTable.playlistId, historyId),
							eq(playlistVideosTable.videoId, ids[2499]),
						),
					)
					.run()
			}
		}

		const text = pieces.join('')
		const document = record(JSON.parse(text))
		const history = rows(document.history)

		expect(pieces.filter((piece) => piece.includes('watchedAt'))).toHaveLength(3)
		expect(history.map((entry) => record(entry).videoId)).toEqual(ids)
		expect(history.at(-1)).toMatchObject({ watchedAt: '1970-01-01T00:00:20.000Z' })
	})

	it('stops reading when the download is cancelled', async () => {
		const response = await download(await newUser())
		const reader = response.body?.getReader()

		await reader?.read()
		await reader?.cancel()

		expect(await reader?.read()).toMatchObject({ done: true })
	})
})
