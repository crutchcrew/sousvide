import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import * as upstream from '#/server/upstream'
import { commentDataFactory } from '#tests/factories/comment'
import { createTestDb } from '#tests/setup/db'

import * as commentsModule from './comments'
import { queueFetchedVideo, queueTopImport } from './import-queue'
import { readList } from './store'
import { replaceList } from './store-write'

function pageOf(videoId: string) {
	return { videoId, commentCount: 1, comments: commentDataFactory.buildList(1), continuation: null }
}

async function settle(): Promise<void> {
	await new Promise<void>((resolve) => {
		setTimeout(resolve, 10)
	})
}

describe('comments import queue', () => {
	let load: Mock<typeof commentsModule.getComments>

	beforeEach(() => {
		// oxlint-disable-next-line typescript/promise-function-async -- A resolved stub; async would need an await.
		load = spyOn(commentsModule, 'getComments').mockImplementation((videoId) =>
			Promise.resolve(pageOf(videoId)),
		)
	})

	afterEach(() => {
		load.mockRestore()
	})

	it('imports the top list of a video in the background', async () => {
		const { db } = createTestDb()

		queueTopImport('queue000001', db)
		await settle()

		expect(readList({ videoId: 'queue000001', list: 'top' }, db)).toMatchObject({ commentCount: 1 })
		expect(load).toHaveBeenCalledWith('queue000001', { continuation: null, sortBy: 'top' })
	})

	it('runs two imports at a time and starts the next when one finishes', async () => {
		const { db } = createTestDb()
		const releases: (() => void)[] = []

		load.mockImplementation(
			// oxlint-disable-next-line typescript/promise-function-async -- Settled by the test through `releases`.
			(videoId) =>
				new Promise((resolve) => {
					releases.push(() => {
						resolve(pageOf(videoId))
					})
				}),
		)

		for (const videoId of ['queue000002', 'queue000003', 'queue000004', 'queue000002']) {
			queueTopImport(videoId, db)
		}

		expect(load).toHaveBeenCalledTimes(2)

		releases[0]?.()
		await settle()

		expect(load).toHaveBeenCalledTimes(3)

		releases[1]?.()
		releases[2]?.()
		await settle()

		expect(readList({ videoId: 'queue000004', list: 'top' }, db)).not.toBeNull()
	})

	it('skips a video whose top list is stored and fresh', async () => {
		const { db } = createTestDb()

		replaceList(
			{ videoId: 'queue000005', list: 'top' },
			{ commentCount: 1, comments: [], continuation: null, now: new Date() },
			db,
		)
		queueTopImport('queue000005', db)
		await settle()

		expect(load).not.toHaveBeenCalled()
	})

	it('skips imports while the comments upstream circuit is open', async () => {
		const { db } = createTestDb()

		const states = spyOn(upstream, 'circuitStates').mockReturnValue({
			...upstream.circuitStates(),
			'innertube-browse': 'open',
		})

		queueTopImport('queue000006', db)
		await settle()
		states.mockRestore()

		expect(load).not.toHaveBeenCalled()
	})

	describe('queueFetchedVideo', () => {
		it('imports a video unless it is a live broadcast', async () => {
			const { db } = createTestDb()

			queueFetchedVideo({ id: 'queue000007', isLive: true }, db)
			await settle()

			expect(load).not.toHaveBeenCalled()

			queueFetchedVideo({ id: 'queue000008', isLive: false }, db)
			await settle()

			expect(readList({ videoId: 'queue000008', list: 'top' }, db)).not.toBeNull()
		})
	})
})
