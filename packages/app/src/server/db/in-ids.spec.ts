import { describe, expect, it } from 'bun:test'

import { channelFactory } from '#tests/factories/channel'
import { createTestDb } from '#tests/setup/db'

import { inIds } from './in-ids'
import { channelsTable } from './schema/youtube'

const { db } = createTestDb()

describe('inIds', () => {
	it('matches the listed ids only, however many there are', async () => {
		const [first, second] = await Promise.all([
			channelFactory.transient({ db }).create(),
			channelFactory.transient({ db }).create(),
			channelFactory.transient({ db }).create(),
		])

		// More than the 32,766 parameters SQLite takes
		const unknown = Array.from({ length: 40_000 }, (_, index) => `unknown-${index}`)

		const rows = await db
			.select({ id: channelsTable.id })
			.from(channelsTable)
			.where(inIds(channelsTable.id, [...unknown, first.id, second.id]))

		expect(rows.map(({ id }) => id).toSorted()).toEqual([first.id, second.id].toSorted())
	})

	it('matches nothing for an empty list, and takes quotes in an id as they are', async () => {
		const quoted = await channelFactory.transient({ db }).create({ id: 'a\'b"c' })

		const [none, one] = await Promise.all(
			[[], [quoted.id]].map(async (ids) =>
				db.select({ id: channelsTable.id }).from(channelsTable).where(inIds(channelsTable.id, ids)),
			),
		)

		expect({ none, one }).toEqual({ none: [], one: [{ id: quoted.id }] })
	})
})
