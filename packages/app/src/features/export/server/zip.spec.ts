import { concatArrayBuffers } from 'bun'
import { describe, expect, it } from 'bun:test'

import { strFromU8, unzipSync } from 'fflate'

import type { Part } from './stream'
import { zipParts, type ZipEntry } from './zip'

const NOW = new Date('2026-12-22T10:00:00Z')

async function* waits(): AsyncGenerator<Part> {
	yield await Promise.resolve('Later ')
	yield new TextEncoder().encode('🍲')
}

async function collect(entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>): Promise<Uint8Array> {
	const pieces = await Array.fromAsync(zipParts(entries, NOW))

	return new Uint8Array(concatArrayBuffers(pieces))
}

async function unzip(entries: ZipEntry[]): Promise<Record<string, string>> {
	const files = unzipSync(await collect(entries))

	return Object.fromEntries(Object.entries(files).map(([name, file]) => [name, strFromU8(file)]))
}

async function names(...titles: string[]): Promise<string[]> {
	const files = await unzip(
		titles.map((name) => ({ folder: 'playlists', name, suffix: '-videos.csv', content: [] })),
	)

	return Object.keys(files)
}

describe('export ZIP', () => {
	it('writes text, bytes and async parts, and entries with nothing in them', async () => {
		const files = await unzip([
			{ name: 'text', suffix: '.txt', content: ['Soup ', '“à la”'] },
			{ folder: 'a/b', name: 'async', suffix: '.txt', content: waits() },
			{ name: 'empty', suffix: '.txt', content: [] },
			{ name: 'blank', suffix: '.txt', content: ['', ''] },
		])

		expect(files).toEqual({
			'text.txt': 'Soup “à la”',
			'a/b/async.txt': 'Later 🍲',
			'empty.txt': '',
			'blank.txt': '',
		})
	})

	it('keeps a title inside its folder and readable', async () => {
		expect(
			await names('../../etc/passwd', 'AC/DC: “Live”?', '...', '', 'Рецепты 🍲', 'a\n\\b'),
		).toEqual([
			'playlists/__.._etc_passwd-videos.csv',
			'playlists/AC_DC_ “Live”_-videos.csv',
			'playlists/_-videos.csv',
			'playlists/_ (2)-videos.csv',
			'playlists/Рецепты 🍲-videos.csv',
			'playlists/a__b-videos.csv',
		])
	})

	it('keeps a title from being a Windows device, and leaves the ones that only look like it', async () => {
		expect(
			await names('CON.notes', 'aux .txt', 'Com1.a.b', 'CON', 'Concert.live', 'COM10.a'),
		).toEqual([
			'playlists/_CON.notes-videos.csv',
			'playlists/_aux .txt-videos.csv',
			'playlists/_Com1.a.b-videos.csv',
			'playlists/CON-videos.csv',
			'playlists/Concert.live-videos.csv',
			'playlists/COM10.a-videos.csv',
		])
	})

	it('tells apart names that a file system takes for one', async () => {
		expect(await names('a/b', 'a:b', 'A_B', 'a_b (2)', 'caf\u00E9', 'cafe\u0301')).toEqual([
			'playlists/a_b-videos.csv',
			'playlists/a_b (2)-videos.csv',
			'playlists/A_B (3)-videos.csv',
			'playlists/a_b (2) (2)-videos.csv',
			'playlists/caf\u00E9-videos.csv',
			'playlists/cafe\u0301 (2)-videos.csv',
		])
	})

	it('cuts a long title between characters', async () => {
		const long = '🍲'.repeat(150)

		expect(await names(long, long)).toEqual([
			`playlists/${'🍲'.repeat(50)}-videos.csv`,
			`playlists/${'🍲'.repeat(50)} (2)-videos.csv`,
		])
	})

	it('tells apart a title and one that is the same once cut, but for a space', async () => {
		const long = 'a'.repeat(199)

		expect(await names(long, `${long} and more`)).toEqual([
			`playlists/${long}-videos.csv`,
			`playlists/${long} (2)-videos.csv`,
		])
	})

	it('reads a long entry only as far as the client has taken it', async () => {
		const pages = 200
		let read = 0

		// Random, so that it doesn't compress into nothing.
		function* history(): Generator<Uint8Array> {
			for (; read < pages; read += 1) {
				yield crypto.getRandomValues(new Uint8Array(50_000))
			}
		}

		const parts = zipParts([{ name: 'history', suffix: '.json', content: history() }], NOW)
		await parts.next()

		expect(read).toBeLessThan(5)

		const sizes: number[] = []

		for await (const { length } of parts) {
			sizes.push(length)
		}

		expect(read).toBe(pages)
		expect(Math.max(...sizes)).toBeLessThan(200_000)
	})

	it('writes one large part in steps', async () => {
		const large = crypto.getRandomValues(new Uint8Array(60_000)).toHex().repeat(10)
		const entry: ZipEntry = { name: 'large', suffix: '.db', content: [large] }

		const pieces = await Array.fromAsync(zipParts([entry], NOW))

		expect(pieces.length).toBeGreaterThan(10)
		expect(await unzip([entry])).toEqual({ 'large.db': large })
	})
})
