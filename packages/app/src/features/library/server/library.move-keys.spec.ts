/** What `moveVideo` writes: one row a move, however many moves; `library.move.spec.ts` covers where it lands. */

import { beforeAll, describe, expect, it } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
import { asc, eq } from 'drizzle-orm'

import { playlistVideosTable } from '#/server/db/schema/library'
import { rankSequence } from '#/server/playlist-rank'
import { playlistFactory } from '#tests/factories/playlist'
import { userFactory, userRowFactory } from '#tests/factories/user'
import { createTestDb } from '#tests/setup/db'

import { moveVideo } from './library'

const { sqlite, db } = createTestDb()

const aliceRow = await userRowFactory.transient({ db }).create({ displayName: 'Alice' })

const alice = userFactory.build({ id: aliceRow.id })

const SIZE = 50

const MOVES = 10_000

const VIDEO_IDS = Array.from(
	{ length: SIZE },
	(_, index) => `move${String(index).padStart(7, '0')}`,
)

function ranks(playlistId: string): Map<string, string> {
	const rows = db
		.select({ videoId: playlistVideosTable.videoId, rank: playlistVideosTable.rank })
		.from(playlistVideosTable)
		.where(eq(playlistVideosTable.playlistId, playlistId))
		.orderBy(asc(playlistVideosTable.rank))
		.all()

	return new Map(rows.map((row) => [row.videoId, row.rank]))
}

/** Rows written on this connection so far: every insert, update and delete, triggers included. */
function totalChanges(): number {
	return sqlite.query<{ n: number }, []>('SELECT total_changes() AS n').get()?.n ?? 0
}

/** A small deterministic generator, so a failure names the same moves every run. */
function sequence(seed: number): () => number {
	let state = seed

	return () => {
		state = (state * 1_103_515_245 + 12_345) % 2_147_483_648

		return state
	}
}

describe('moveVideo keys', () => {
	beforeAll(async () => {
		for (const id of ['random', 'narrow', 'other']) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows.
			await playlistFactory.transient({ db }).create({ id, userId: alice.id })
		}

		const keys = rankSequence(SIZE)

		sqlite.run(`INSERT INTO videos (id) VALUES ${VIDEO_IDS.map((id) => `('${id}')`).join(',')}`)

		for (const playlistId of ['random', 'narrow', 'other']) {
			sqlite.run(
				`INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES ${VIDEO_IDS.map(
					(id, index) => `('${playlistId}', '${id}', '${keys[index]}', 0)`,
				).join(',')}`,
			)
		}
	})

	it(`writes one row for each of ${MOVES} random moves, and never renumbers another`, () => {
		const next = sequence(42)
		const order = [...VIDEO_IDS]
		const written: number[] = []
		let renumbered = 0

		for (let move = 0; move < MOVES; move += 1) {
			const videoId = order.splice(next() % order.length, 1)[0] ?? ''
			const index = next() % (order.length + 1)
			const after = index === 0 ? null : (order[index - 1] ?? null)
			const before = ranks('random')
			const changes = totalChanges()

			moveVideo(alice, { playlistId: 'random', videoId, after }, db)
			written.push(totalChanges() - changes)
			order.splice(index, 0, videoId)

			const now = ranks('random')

			renumbered += [...now].filter(
				([id, rank]) => id !== videoId && before.get(id) !== rank,
			).length

			if ([...now.keys()].join(',') !== order.join(',')) {
				throw new Error(`move ${move} left the playlist out of order`)
			}
		}

		const longest = Math.max(...[...ranks('random').values()].map((rank) => rank.length))

		invariant.log(`[keys] longest key after ${MOVES} random moves in ${SIZE} videos: ${longest}`)

		expect([new Set(written), renumbered, new Set(ranks('random').values()).size]).toEqual([
			new Set([1]),
			0,
			SIZE,
		])
	})

	it(`still writes one row a move when ${MOVES} moves all land in the same gap`, () => {
		const [top, first, second] = VIDEO_IDS
		const written = new Set<number>()

		// The two videos take turns directly below the top one: the gap they share halves each time.
		for (let move = 0; move < MOVES; move += 1) {
			const changes = totalChanges()

			moveVideo(
				alice,
				{ playlistId: 'narrow', videoId: move % 2 === 0 ? second : first, after: top },
				db,
			)
			written.add(totalChanges() - changes)
		}

		const now = ranks('narrow')
		const longest = Math.max(...[...now.values()].map((rank) => rank.length))

		invariant.log(`[keys] longest key after ${MOVES} moves into one gap: ${longest}`)

		expect([written, [...now.keys()].slice(0, 3), new Set(now.values()).size]).toEqual([
			new Set([1]),
			[top, first, second],
			SIZE,
		])
	})

	it('leaves every other playlist as it was', () => {
		expect([...ranks('other').values()]).toEqual(rankSequence(SIZE))
	})
})
