import { beforeAll, describe, expect, it, spyOn } from 'bun:test'
import { readdirSync } from 'node:fs'
import { setImmediate as yieldToEventLoop } from 'node:timers/promises'

import * as library from '#/features/export/server/library'
import { systemPlaylistId } from '#/server/db/schema/library'
import type { User } from '#/server/user'
import { tempEntries, tempModes } from '#tests/helpers/temp'

import { newUser } from '../imports/_fixtures'
import { fill } from './_fixtures'
import { download } from './_library'

/** What the directories the database is made in are named after. */
const PREFIX = 'sousvide-export-'

function openFiles(): number {
	return readdirSync('/dev/fd').length
}

describe('the temporary file of a NewPipe export', () => {
	let owner: User
	let left: string[]
	let open: number

	beforeAll(async () => {
		owner = await newUser()
		// Random enough not to fit in one piece.
		fill(
			systemPlaylistId(owner.id, 'history'),
			Array.from({ length: 5000 }, (_, n) => ({
				id: crypto.randomUUID().replaceAll('-', '').slice(0, 11),
				at: n,
			})),
		)

		const response = await download(owner, 'newpipe')
		await response.bytes()

		left = tempEntries(PREFIX)
		open = openFiles()
	})

	it('is only the owner’s while it is written, and goes when the client leaves then', async () => {
		const { body } = await download(owner, 'newpipe')
		const reader = body?.getReader()
		const read = reader?.read()

		while (tempModes(PREFIX, left).every((modes) => !Object.hasOwn(modes, 'newpipe.db'))) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- waits for the file to appear
			await yieldToEventLoop()
		}

		expect(tempModes(PREFIX, left)).toEqual([{ '.': '700', 'newpipe.db': '600' }])

		await reader?.cancel()

		expect(await read).toEqual({ done: true, value: undefined })
		expect(tempEntries(PREFIX)).toEqual(left)
		expect(openFiles()).toBe(open)
	})

	it('is gone before the first byte is sent, and closed when the client leaves', async () => {
		const { body } = await download(owner, 'newpipe')
		const reader = body?.getReader()
		const first = await reader?.read()

		expect(first?.done).toBe(false)
		expect(tempEntries(PREFIX)).toEqual(left)
		expect(openFiles()).toBe(open + 1)

		await reader?.cancel()

		expect(openFiles()).toBe(open)
	})

	it('is closed after the whole download', async () => {
		const response = await download(owner, 'newpipe')
		await response.bytes()

		expect(tempEntries(PREFIX)).toEqual(left)
		expect(openFiles()).toBe(open)
	})

	it('goes when the export fails', async () => {
		const failing = spyOn(library, 'readHistory').mockImplementation(() => {
			throw new Error('The database is gone')
		})

		try {
			const response = await download(owner, 'newpipe')

			expect(async () => response.bytes()).toThrow('The database is gone')
		} finally {
			failing.mockRestore()
		}

		expect(tempEntries(PREFIX)).toEqual(left)
		expect(openFiles()).toBe(open)
	})
})
