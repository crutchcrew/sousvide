import { describe, expect, it } from 'bun:test'

import { parsePlaylist, parseSubscriptions, parseWatchHistory, TakeoutFormatError } from './takeout'

const CHANNEL = 'UCBJycsmduvYEL83R_U4JriQ'

/* Takeout translates CSV headers and the words before a history title with the account's language. */
describe('Takeout import in another language', () => {
	describe('parseSubscriptions', () => {
		it('reads a file with a translated header by position', () => {
			const csv = [
				'Идентификатор канала,URL канала,Название канала',
				`${CHANNEL},http://www.youtube.com/channel/${CHANNEL},Канал`,
				'not-a-channel,http://www.youtube.com/channel/x,Broken',
			].join('\n')

			expect(parseSubscriptions(csv)).toEqual({
				items: [{ channelId: CHANNEL, title: 'Канал' }],
				skipped: 1,
			})
		})

		it('rejects a channels/ CSV, which only starts with a channel id', () => {
			const csv = `Идентификатор канала,Название канала\n${CHANNEL},Мой канал`

			expect(() => parseSubscriptions(csv)).toThrow(TakeoutFormatError)
		})
	})

	describe('parsePlaylist', () => {
		it('reads a file with a translated header by position, titled by its file name', () => {
			const csv = [
				'Идентификатор видео,Временная метка создания видео из плейлиста',
				'dQw4w9WgXcQ,2023-05-01T10:00:00+00:00',
				'short,2023-05-01T10:00:00+00:00',
			].join('\n')

			expect(parsePlaylist('Музыка-видео.csv', csv)).toEqual({
				playlist: {
					title: 'Музыка-видео',
					kind: null,
					videos: [{ videoId: 'dQw4w9WgXcQ', addedAt: Date.parse('2023-05-01T10:00:00+00:00') }],
				},
				skipped: 1,
			})
		})
	})

	describe('parseWatchHistory', () => {
		it('reads an English title that ends with its own link as before: “Watched ” is all that is cut', async () => {
			const url = 'https://www.youtube.com/watch?v=9bZkp7q19f0'
			const entry = { header: 'YouTube', time: '2024-03-01T12:00:00.000Z', titleUrl: url }

			const json = JSON.stringify([
				{ ...entry, title: `Watched My link is ${url}` },
				{ ...entry, title: 'Watched Never Gonna Give You Up' },
			])

			const { items } = await parseWatchHistory(new Blob([json]).stream())

			expect(items.map((item) => item.title)).toEqual([
				`My link is ${url}`,
				'Never Gonna Give You Up',
			])
		})

		it('cuts the words before a title, read off a video that is gone since', async () => {
			const gone = 'https://www.youtube.com/watch?v=9bZkp7q19f0'
			const entry = { header: 'YouTube', time: '2024-03-01T12:00:00.000Z', titleUrl: gone }

			const json = JSON.stringify([
				{ ...entry, title: 'Вы посмотрели Never Gonna Give You Up' },
				{ ...entry, title: `Вы посмотрели ${gone}` },
				{ ...entry, title: 'Вы посмотрели Watched by many' },
			])

			const { items } = await parseWatchHistory(new Blob([json]).stream())

			expect(items.map((item) => item.title)).toEqual([
				'Never Gonna Give You Up',
				null,
				'Watched by many',
			])
		})
	})
})
