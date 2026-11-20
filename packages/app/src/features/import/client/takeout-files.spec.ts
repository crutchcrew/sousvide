import { describe, expect, it } from 'bun:test'

import { unzipSync } from 'fflate'

import { isLooseTakeout, takeoutBody } from './takeout-files'

const CHANNEL = `UC${'a'.repeat(22)}`

const SUBSCRIPTIONS = `Идентификатор канала,URL канала,Название канала\n${CHANNEL},http://www.youtube.com/channel/${CHANNEL},Канал\n`

const PLAYLIST =
	'Идентификатор видео,Временная метка создания видео из плейлиста\nabcdefghijk,2026-10-01T10:00:00+00:00\n'

const HISTORY = JSON.stringify([
	{
		header: 'YouTube',
		titleUrl: 'https://www.youtube.com/watch?v=abcdefghijk',
		time: '2026-10-01T10:00:00Z',
	},
])

async function packed(files: File[]) {
	const body = await takeoutBody(files)
	const bytes = new Uint8Array(await body.arrayBuffer())

	return Object.keys(unzipSync(bytes)).toSorted()
}

describe('Takeout files', () => {
	describe('takeoutBody', () => {
		it('packs loose files under Takeout’s English paths by their names', async () => {
			const paths = await packed([
				new File(['Channel ID\n'], 'subscriptions.csv'),
				new File(['Video ID\n'], 'Watch later-videos.csv'),
				new File(['[]'], 'watch-history.json'),
			])

			expect(paths).toEqual([
				'history/watch-history.json',
				'playlists/Watch later-videos.csv',
				'subscriptions/subscriptions.csv',
			])
		})

		it('packs files named in another language where the server reads them, by their content', async () => {
			const paths = await packed([
				new File([SUBSCRIPTIONS], 'подписки.csv'),
				new File([PLAYLIST], 'Музыка-видео.csv'),
				new File([HISTORY], 'история просмотров.json'),
			])

			expect(paths).toEqual([
				'history/watch-history.json',
				'playlists/Музыка-видео.csv',
				'subscriptions/subscriptions.csv',
			])
		})

		it('refuses two files of one kind instead of dropping one', async () => {
			const files = [
				new File([SUBSCRIPTIONS], 'подписки.csv'),
				new File([SUBSCRIPTIONS], 'ещё.csv'),
			]

			// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
			await expect(takeoutBody(files)).rejects.toThrow('“ещё.csv” holds the same data')
		})

		it('refuses a file that is no Takeout file by name or content', async () => {
			const files = [new File([SUBSCRIPTIONS], 'подписки.csv'), new File(['{}'], 'notes.json')]

			// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
			await expect(takeoutBody(files)).rejects.toThrow('“notes.json” isn’t a Takeout file')
		})
	})

	describe('isLooseTakeout', () => {
		it.each([
			[
				'a watch history under a translated name',
				new File([HISTORY], 'история просмотров.json'),
				true,
			],
			['an Invidious export', new File(['{"subscriptions":[]}'], 'export.json'), false],
			['an archive', new File(['PK\u0003\u0004'], 'takeout.zip'), false],
		])('is %s loose Takeout data', async (_name, file, loose) => {
			expect(await isLooseTakeout(file)).toBe(loose)
		})
	})
})
