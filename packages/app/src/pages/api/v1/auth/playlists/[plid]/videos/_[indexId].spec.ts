import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { type } from 'arktype'
import { asc, eq } from 'drizzle-orm'

import { PATCH as moveNative } from '#/pages/api/playlists/[playlistId]/videos/[videoId]'
import { db } from '#/server/db'
import { playlistVideosTable } from '#/server/db/schema/library'
import { toUser } from '#/server/user'
import * as videos from '#/server/video'
import { playlistFactory } from '#tests/factories/playlist'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory, videoInfoFactory } from '#tests/factories/video'
import { answer, type Answer } from '#tests/helpers/api'
import { apiContextStub } from '#tests/setup/astro'

import { GET as readPlaylist } from '../index'
import { DELETE as removeEntry } from './[indexId]'
import { POST as addEntry } from './index'

/* The handlers use the default database, which outlives a run: every row gets a fresh id. */
const suffix = crypto.randomUUID().replaceAll('-', '')

const alice = toUser(
	await userRowFactory
		.transient({ db })
		.create({ id: suffix.slice(0, 16), username: `alice-${suffix}` }),
)

/* A video id ends in one of 16 characters (`lib/video-query.ts`); `A` is one. */
const [firstId, secondId, thirdId] = ['a', 'b', 'c'].map(
	(letter) => `${letter}${suffix.slice(0, 9)}A`,
)

const added = type({ indexId: 'string', videoId: 'string' })

const listed = type({ videos: type({ indexId: 'string', videoId: 'string' }).array() })

const ORIGIN = 'https://video.example'

interface InvidiousCall {
	params: Record<string, string>
	body?: { videoId: string }
}

/** The context of an Invidious call by Alice to `/api/v1/auth/<path>`. */
function invidious(method: string, path: string, { params, body }: InvidiousCall) {
	const request = new Request(`${ORIGIN}/api/v1/auth/${path}`, {
		method,
		headers: { 'content-type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body),
	})

	return apiContextStub(request, { params, locals: { user: alice } })
}

/** The answer to adding a video, and the `indexId` of the entry it answered. */
async function add(
	playlistId: string,
	videoId: string,
): Promise<{ response: Answer; indexId: string }> {
	const context = invidious('POST', `playlists/${playlistId}/videos`, {
		params: { plid: playlistId },
		body: { videoId },
	})

	const response = await answer(addEntry(context, true))

	return { response, indexId: added.assert(JSON.parse(response.text)).indexId }
}

async function remove(playlistId: string, indexId: string): Promise<Answer> {
	const context = invidious('DELETE', `playlists/${playlistId}/videos/${indexId}`, {
		params: { plid: playlistId, indexId },
	})

	return answer(removeEntry(context, true))
}

/** Move a video to the top through the native API, which names the entry by its video. */
async function moveToTop(playlistId: string, videoId: string): Promise<Answer> {
	const request = new Request(`${ORIGIN}/api/playlists/${playlistId}/videos/${videoId}`, {
		method: 'PATCH',
		body: JSON.stringify({ after: null }),
	})

	return answer(
		moveNative(
			apiContextStub(request, { params: { playlistId, videoId }, locals: { user: alice } }),
		),
	)
}

/** The `indexId` the playlist lists for each of its videos, by video. */
async function indexIds(playlistId: string): Promise<Record<string, string>> {
	const { text } = await answer(
		readPlaylist(
			invidious('GET', `playlists/${playlistId}`, { params: { plid: playlistId } }),
			true,
		),
	)

	return Object.fromEntries(
		listed.assert(JSON.parse(text)).videos.map((entry) => [entry.videoId, entry.indexId]),
	)
}

function order(playlistId: string): string[] {
	return db
		.select({ videoId: playlistVideosTable.videoId })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.orderBy(asc(playlistVideosTable.rank))
		.all()
		.map((row) => row.videoId)
}

async function freshPlaylist(title: string): Promise<string> {
	const id = `${title}${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`

	await playlistFactory.transient({ db }).create({ id, userId: alice.id, title: id })

	return id
}

describe('DELETE /api/v1/auth/playlists/:plid/videos/:indexId', () => {
	beforeAll(async () => {
		for (const id of [firstId, secondId, thirdId]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows.
			await videoFactory.transient({ db }).create({ id })
		}
	})

	beforeEach(() => {
		// YouTube is never asked: the videos are stored already.
		spyOn(videos, 'getVideoInfo').mockResolvedValue(videoInfoFactory.build())
	})

	afterEach(() => {
		mock.restore()
	})

	it('answers 404 for the id of a removed entry, and leaves the video added after it', async () => {
		const playlistId = await freshPlaylist('reused')

		const first = await add(playlistId, firstId)
		const saved = first.indexId
		const removed = await remove(playlistId, saved)

		expect([first.response.headers.get('Location'), removed.status]).toEqual([
			`${ORIGIN}/api/v1/auth/playlists/${playlistId}/videos/${saved}`,
			204,
		])

		const second = await add(playlistId, secondId)
		const stale = await remove(playlistId, saved)

		expect([stale.status, stale.text, order(playlistId)]).toEqual([
			404,
			JSON.stringify({ error: 'Playlist does not contain index' }),
			[secondId],
		])
		expect(second.indexId).not.toBe(saved)
	})

	it('keeps the id of an entry through a move, and removes that entry by it', async () => {
		const playlistId = await freshPlaylist('moved')
		const saved: Record<string, string> = {}

		for (const videoId of [firstId, secondId, thirdId]) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Each add goes on top of the one before.
			const { indexId } = await add(playlistId, videoId)

			saved[videoId] = indexId
		}

		const moved = await moveToTop(playlistId, firstId)

		expect([moved.status, order(playlistId), await indexIds(playlistId)]).toEqual([
			200,
			[firstId, thirdId, secondId],
			saved,
		])

		const removed = await remove(playlistId, saved[firstId] ?? '')

		expect([removed.status, order(playlistId)]).toEqual([204, [thirdId, secondId]])
	})

	it('answers 404 for an id no entry has, and changes nothing', async () => {
		const playlistId = await freshPlaylist('unknown')

		await add(playlistId, firstId)

		const answers = await Promise.all(
			['0123456789ABCDEF', '6130', 'not-hex', ''].map(async (id) => remove(playlistId, id)),
		)

		expect([answers.map((each) => each.status), order(playlistId)]).toEqual([
			[404, 404, 404, 404],
			[firstId],
		])
	})
})
