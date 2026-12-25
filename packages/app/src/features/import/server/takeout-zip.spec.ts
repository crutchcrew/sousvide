import { gc } from 'bun'
import { describe, expect, it } from 'bun:test'
import { memoryUsage } from 'node:process'

import { strToU8, zipSync } from 'fflate'

import { readTakeoutZip, type TakeoutArchive } from './takeout-zip'

const ROOT = 'Takeout/YouTube and YouTube Music'

const SUBSCRIPTIONS = 'Channel ID,Channel URL,Channel title\nUCSJ4gkVC6NrvII8umztf0Ow,u,Lofi Girl\n'

const NO_CAPS = { file: 1000, batch: 1000, history: 1000 }

function blob(files: Record<string, string>, level: 0 | 1 = 1): Blob {
	const entries: Record<string, Uint8Array> = {}

	for (const [name, content] of Object.entries(files)) {
		entries[name] = strToU8(content)
	}

	return new Blob([zipSync(entries, { level })])
}

async function text(stream: TakeoutArchive['history']): Promise<string> {
	const content = await new Response(stream).text()

	return content
}

/** Declares every entry of the zip as 10 bytes, whatever it holds. */
function forgeSizes(bytes: Uint8Array<ArrayBuffer>): Blob {
	const view = new DataView(bytes.buffer)

	for (let index = 0; index < bytes.length - 46; index += 1) {
		if (view.getUint32(index, true) === 0x02_01_4b_50) {
			view.setUint32(index + 24, 10, true)
		}
	}

	return new Blob([bytes])
}

/** A history file's text: one entry per link. */
function historyOf(...urls: string[]): string {
	return JSON.stringify(
		urls.map((titleUrl) => ({ header: 'YouTube', titleUrl, time: '2026-10-01T10:00:00Z' })),
	)
}

describe('Takeout ZIP', () => {
	it('reads subscriptions, playlists and history by path', async () => {
		const archive = await readTakeoutZip(
			blob({
				[`${ROOT}/subscriptions/subscriptions.csv`]: SUBSCRIPTIONS,
				[`${ROOT}/playlists/playlists.csv`]: 'Playlist ID\n',
				[`${ROOT}/playlists/Watch later-videos.csv`]:
					'Video ID,Playlist video creation timestamp\n',
				[`${ROOT}/history/watch-history.json`]: '[]',
				'Takeout/Drive/notes.txt': 'ignored',
			}),
		)

		const names = archive.playlists.map((playlist) => playlist.name)

		expect(archive.subscriptions).toBe(SUBSCRIPTIONS)
		expect(names).toEqual(['playlists.csv', 'Watch later-videos.csv'])
		expect(await text(archive.history)).toBe('[]')
	})

	it('does not take the search history as an HTML watch history', async () => {
		const archive = await readTakeoutZip(
			blob({
				[`${ROOT}/subscriptions/subscriptions.csv`]: SUBSCRIPTIONS,
				[`${ROOT}/history/search-history.html`]: '<html></html>',
			}),
		)

		expect(archive.htmlHistory).toBe(false)
	})

	it('reads stored entries and archives without a Takeout prefix', async () => {
		const archive = await readTakeoutZip(
			blob({ 'subscriptions/subscriptions.csv': SUBSCRIPTIONS }, 0),
		)

		expect(archive.subscriptions).toBe(SUBSCRIPTIONS)
	})

	describe('from an account in another language', () => {
		/* Google translates the folders, the files and the CSV headers; these are a Russian export's. */
		const RUSSIAN = 'Takeout/YouTube и YouTube Music'
		const CHANNEL = 'UCSJ4gkVC6NrvII8umztf0Ow'

		const subscriptions = `Идентификатор канала,URL канала,Название канала\n${CHANNEL},http://www.youtube.com/channel/${CHANNEL},Lofi Girl\n`

		const playlist =
			'Идентификатор видео,Временная метка создания видео из плейлиста\nabcdefghijk,2026-10-01T10:00:00+00:00\n'

		const watched = historyOf('https://www.youtube.com/watch?v=abcdefghijk')

		const files = {
			[`${RUSSIAN}/подписки/подписки.csv`]: subscriptions,
			[`${RUSSIAN}/плейлисты/Музыка-видео.csv`]: playlist,
			[`${RUSSIAN}/плейлисты/плейлисты.csv`]:
				'Идентификатор плейлиста,Название плейлиста\nPLabc,Музыка\n',
			[`${RUSSIAN}/история/история просмотров.json`]: watched,
			[`${RUSSIAN}/история/история поиска.json`]: historyOf(
				'https://www.youtube.com/results?search_query=lofi',
			),
			// The files a channel id or a video id alone would wrongly take.
			[`${RUSSIAN}/каналы/канал.csv`]: `Идентификатор канала,Название канала,Видимость канала\n${CHANNEL},Мой канал,Открытый\n`,
			[`${RUSSIAN}/комментарии/комментарии.csv`]: `Идентификатор комментария,Идентификатор канала,Время,Идентификатор видео\nUgxabcdefghijklmnop,${CHANNEL},2026-10-01T10:00:00+00:00,abcdefghijk\n`,
			// Another product's copy of the same activity is not YouTube's export.
			'Takeout/Мои действия/YouTube/Мои действия.json': watched,
		}

		it('reads subscriptions, playlists and history by their content, whatever they are called', async () => {
			const archive = await readTakeoutZip(blob(files))

			expect({ ...archive, history: await text(archive.history) }).toEqual({
				subscriptions,
				playlists: [{ name: 'Музыка-видео.csv', csv: playlist }],
				history: watched,
				htmlHistory: false,
			})
		})

		it('takes nothing from a Takeout that has the activity only in another product', async () => {
			const activity = blob({ 'Takeout/Мои действия/YouTube/Мои действия.json': watched })

			// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
			await expect(readTakeoutZip(activity)).rejects.toThrow('No YouTube data')
		})

		it('says the history is HTML when the export has it in that format', async () => {
			const { [`${RUSSIAN}/история/история просмотров.json`]: _json, ...rest } = files

			const archive = await readTakeoutZip(
				blob({ ...rest, [`${RUSSIAN}/история/история просмотров.html`]: '<html></html>' }),
			)

			expect(archive).toMatchObject({ subscriptions, history: null, htmlHistory: true })
		})
	})

	// oxlint-disable typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
	it('rejects an archive with no YouTube data and non-ZIP bytes', async () => {
		const drive = blob({ 'Takeout/Drive/a.txt': 'x' })

		await expect(readTakeoutZip(drive)).rejects.toThrow('No YouTube data')
		const zeros = new Blob([new Uint8Array(40)])
		const tiny = new Blob([new Uint8Array(3)])

		await expect(readTakeoutZip(zeros)).rejects.toThrow('not a ZIP')
		await expect(readTakeoutZip(tiny)).rejects.toThrow('not a ZIP')
	})

	it('rejects duplicate files and too many playlists before inflating anything', async () => {
		const subscriptions = blob({
			'a/subscriptions/subscriptions.csv': SUBSCRIPTIONS,
			'b/subscriptions/subscriptions.csv': SUBSCRIPTIONS,
		})

		const history = blob({
			'a/history/watch-history.json': '[]',
			'b/history/watch-history.json': '[]',
		})

		const playlists = blob({ 'a/playlists/x-videos.csv': 'x', 'b/playlists/x-videos.csv': 'x' })

		const many = blob(
			Object.fromEntries(
				Array.from({ length: 201 }, (_, index) => [`playlists/${index}-videos.csv`, 'x']),
			),
		)

		await expect(readTakeoutZip(subscriptions)).rejects.toThrow('more than one subscriptions.csv')
		await expect(readTakeoutZip(history)).rejects.toThrow('more than one watch-history.json')
		await expect(readTakeoutZip(playlists)).rejects.toThrow('same name')
		await expect(readTakeoutZip(many)).rejects.toThrow('more than 200 playlists')
	})

	it('stops at the size caps even when the declared size is forged', async () => {
		const bytes = zipSync({ 'subscriptions/subscriptions.csv': new Uint8Array(200_000) })
		const limits = { file: 10_000, batch: 10_000, history: 10_000 }

		await expect(readTakeoutZip(new Blob([bytes]), limits)).rejects.toThrow('too large')
		await expect(readTakeoutZip(forgeSizes(bytes), limits)).rejects.toThrow('Invalid ZIP')
	})

	it('fails the history stream at once when it holds more than its header declares', async () => {
		const bytes = zipSync({ 'history/watch-history.json': new Uint8Array(200_000) })
		const archive = await readTakeoutZip(forgeSizes(bytes), NO_CAPS)

		// oxlint-disable-next-line typescript/no-non-null-assertion
		const reader = archive.history!.getReader()

		// The first read already fails: no chunk of the lying entry is handed out first.
		// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
		await expect(reader.read()).rejects.toThrow('Invalid ZIP')
	})

	it('reads a history whose size equals the cap', async () => {
		const bytes = zipSync({ 'history/watch-history.json': new Uint8Array(5000) })
		const limits = { file: 1000, batch: 1000, history: 5000 }
		const archive = await readTakeoutZip(new Blob([bytes]), limits)

		expect(await text(archive.history)).toHaveLength(5000)
	})

	it('caps the playlist files together', async () => {
		const playlists = new Blob([
			zipSync({
				'playlists/a-videos.csv': new Uint8Array(600),
				'playlists/b-videos.csv': new Uint8Array(600),
			}),
		])

		await expect(readTakeoutZip(playlists, NO_CAPS)).rejects.toThrow('too large')
	})

	// oxlint-enable typescript/await-thenable, typescript/no-confusing-void-expression

	it('streams a decompression bomb of a history without holding it in memory', async () => {
		const SIZE = 150 * 1024 * 1024
		const GC_EVERY = 16 * 1024 * 1024
		const archiveBlob = new Blob([zipSync({ 'history/watch-history.json': new Uint8Array(SIZE) })])
		const compressed = archiveBlob.size

		gc(true)

		const archive = await readTakeoutZip(archiveBlob, { file: 1000, batch: 1000, history: SIZE })
		const before = memoryUsage().rss
		let peak = 0
		let total = 0
		let sinceCollected = 0

		// oxlint-disable-next-line typescript/no-non-null-assertion
		for await (const chunk of archive.history!) {
			total += chunk.length
			sinceCollected += chunk.length

			/*
			 * Chunks the stream let go of still count in RSS until the GC runs, and nothing makes it run
			 * during the loop: left alone, it has let all 150 MB pile up on a CI runner. Collecting every
			 * 16 MB measures what the stream holds on to, not when the GC gets around to it.
			 */
			if (sinceCollected >= GC_EVERY) {
				sinceCollected = 0
				gc(true)
			}

			peak = Math.max(peak, memoryUsage().rss - before)
		}

		expect(compressed).toBeLessThan(1024 * 1024)
		expect(total).toBe(SIZE)
		// Reading it whole would add the full 150 MB, which no collection can free, and a copy while joining the chunks.
		expect(peak).toBeLessThan(SIZE)
		// Packing and inflating 150 MB is seconds of CPU work: a slow CI runner has needed more than the default 5 s.
	}, 30_000)
})
