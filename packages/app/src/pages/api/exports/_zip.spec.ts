import { describe, expect, it } from 'bun:test'

import { streamParts } from '#/features/export/server/stream'
import { zipParts, type ZipEntry } from '#/features/export/server/zip'
import { extractNewPipeDatabase, isZip } from '#/features/import/server/formats/zip'
import { readTakeoutZip } from '#/features/import/server/takeout-zip'

const ROOT = 'Takeout/YouTube and YouTube Music'

async function archive(entries: ZipEntry[]): Promise<Blob> {
	const stream = streamParts(zipParts(entries, new Date()))
	const blob = await new Response(stream).blob()

	return blob
}

/* Here rather than beside the writer: a feature doesn't import another, and this is about both. */
describe('the importer reads the ZIP files of an export', () => {
	it('a Takeout, with empty files and names in any script', async () => {
		const folder = `${ROOT}/playlists`
		const history = `[${'{"time":"2026-12-22"},'.repeat(20_000)}{}]`

		const file = await archive([
			{
				folder: `${ROOT}/subscriptions`,
				name: 'subscriptions',
				suffix: '.csv',
				content: ['Channel ID\n'],
			},
			{
				folder,
				name: 'Рецепты/супы 🍲',
				suffix: '-videos.csv',
				content: ['Video ID\n', 'exportvid01\n'],
			},
			{ folder, name: 'Empty', suffix: '-videos.csv', content: [] },
			{ folder, name: 'empty', suffix: '-videos.csv', content: [''] },
			{ folder: `${ROOT}/history`, name: 'watch-history', suffix: '.json', content: [history] },
		])

		const read = await readTakeoutZip(file)

		expect(await isZip(file)).toBe(true)
		expect(read).toMatchObject({
			subscriptions: 'Channel ID\n',
			playlists: [
				{ name: 'Рецепты_супы 🍲-videos.csv', csv: 'Video ID\nexportvid01\n' },
				{ name: 'Empty-videos.csv', csv: '' },
				{ name: 'empty (2)-videos.csv', csv: '' },
			],
		})
		expect(await new Response(read.history).text()).toBe(history)
	})

	it('a NewPipe database', async () => {
		const database = crypto.getRandomValues(new Uint8Array(60_000))

		const file = await archive([
			{ name: 'preferences', suffix: '.json', content: [] },
			{ name: 'newpipe', suffix: '.db', content: [database] },
		])

		expect(extractNewPipeDatabase(await file.bytes())).toEqual(database)
	})
})
