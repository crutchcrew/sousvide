import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { strToU8, unzipSync, zipSync } from 'fflate'

import * as store from '#/features/import/server/store'
import { HTML_HISTORY } from '#/features/import/server/takeout-entries'
import { warmingProgress } from '#/server/import-warming'
import { BODY_LIMITS } from '#/server/limits'
import { describeAuthz } from '#tests/helpers/authz'

import { POST } from './[kind]'
import { ask, call, channelId, INVIDIOUS, library, newUser, ROOT, TAKEOUT } from './_fixtures'
import * as warm from './_warm'
import { POST as preview } from './preview'

describe('POST /api/imports/preview', () => {
	let warming: Mock<typeof warm.warmAfterImport>
	let writes: { mockRestore: () => void; mock: { calls: unknown[] } }[]

	/* The spies are made and restored by hooks, so a failing test can't leave them for the next one. */
	beforeEach(() => {
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
		writes = [
			spyOn(store, 'importSubscriptions'),
			spyOn(store, 'importPlaylists'),
			spyOn(store, 'importHistory'),
		]
	})

	afterEach(() => {
		warming.mockRestore()

		for (const write of writes) {
			write.mockRestore()
		}
	})

	describeAuthz([
		{ method: 'POST', path: '/api/imports/preview', handler: preview },
		{ method: 'POST', path: '/api/imports/auto', handler: POST, params: { kind: 'auto' } },
	])

	describe('reading', () => {
		it('names the format and counts each kind of data without writing anything', async () => {
			const user = await newUser()

			const before = library(user.id)
			const response = await ask(INVIDIOUS, user)
			const found = await response.json()

			expect(response.status).toBe(200)
			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(found).toEqual({
				format: 'Invidious',
				counts: { subscriptions: 2, playlists: 1, history: 2 },
				errors: [],
			})
			expect(library(user.id)).toEqual(before)
			expect(warmingProgress(user.id)).toBeNull()
			expect(warming).not.toHaveBeenCalled()

			for (const write of writes) {
				expect(write.mock.calls).toHaveLength(0)
			}
		})

		it('recognizes a Takeout ZIP and OPML from their contents, whatever the upload is called', async () => {
			const user = await newUser()
			const feed = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`
			const takeoutResponse = await ask(TAKEOUT, user)
			const opmlResponse = await ask(`<opml><body><outline xmlUrl="${feed}"/></body></opml>`, user)

			expect(await takeoutResponse.json()).toMatchObject({
				format: 'Google Takeout',
				counts: { subscriptions: 1, playlists: 1, history: 0 },
			})
			expect(await opmlResponse.json()).toMatchObject({
				format: 'OPML',
				counts: { subscriptions: 1, playlists: 0, history: 0 },
			})
		})

		it('reads a Takeout exported in another language, where folders, files and headers are translated', async () => {
			const user = await newUser()
			const root = 'Takeout/YouTube и YouTube Music'

			const russian = zipSync({
				[`${root}/подписки/подписки.csv`]: strToU8(
					`Идентификатор канала,URL канала,Название канала\n${channelId},http://www.youtube.com/channel/${channelId},Канал\n`,
				),
				[`${root}/плейлисты/Музыка-видео.csv`]: strToU8(
					'Идентификатор видео,Временная метка создания видео из плейлиста\nabcdefghijk,2026-10-01T10:00:00+00:00\n',
				),
				[`${root}/история/история просмотров.json`]: strToU8(
					JSON.stringify([
						{
							header: 'YouTube',
							title: 'Вы посмотрели Видео',
							titleUrl: 'https://www.youtube.com/watch?v=abcdefghijk',
							time: '2026-10-01T10:00:00Z',
						},
					]),
				),
				[`${root}/каналы/канал.csv`]: strToU8(
					`Идентификатор канала,Название канала\n${channelId},Мой канал\n`,
				),
			})

			const response = await ask(russian, user)

			expect(await response.json()).toEqual({
				format: 'Google Takeout',
				counts: { subscriptions: 1, playlists: 1, history: 1 },
				errors: [],
			})
		})

		it('says a recognized file with nothing in it holds zero of everything', async () => {
			const user = await newUser()
			const response = await ask('<opml><body/></opml>', user)

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({
				format: 'OPML',
				counts: { subscriptions: 0, playlists: 0, history: 0 },
			})
		})
	})

	describe('errors', () => {
		it('answers an unknown format with its own typed error, for text and for a ZIP alike', async () => {
			const user = await newUser()
			const text = await ask('not an export', user)
			const archive = await ask(zipSync({ 'notes.txt': strToU8('hello') }), user)

			for (const response of [text, archive]) {
				expect(response.status).toBe(422)
				expect(response.headers.get('Cache-Control')).toBe('no-store')
			}

			expect(await text.json()).toEqual({
				error: { code: 'UNRECOGNIZED_FORMAT', message: 'Data format is not recognized' },
			})
		})

		it('names the cause for a Takeout archive without YouTube data, instead of calling it unrecognized', async () => {
			const user = await newUser()
			const response = await ask(zipSync({ 'Takeout/Drive/notes.txt': strToU8('hello') }), user)

			expect(response.status).toBe(400)
			expect(await response.json()).toEqual({
				error: {
					code: 'INVALID_TAKEOUT',
					message:
						'No YouTube data found in this archive. Choose “YouTube and YouTube Music” when you export from Google Takeout',
				},
			})
		})

		it('says to export the history as JSON when the archive has it as HTML, and still reads the rest', async () => {
			const user = await newUser()
			const html = { [`${ROOT}/history/watch-history.html`]: strToU8('<html></html>') }
			const withRest = await ask(zipSync({ ...unzipSync(TAKEOUT), ...html }), user)
			const alone = await ask(zipSync(html), user)

			expect(await withRest.json()).toEqual({
				format: 'Google Takeout',
				counts: { subscriptions: 1, playlists: 1, history: 0 },
				errors: [HTML_HISTORY],
			})
			expect(alone.status).toBe(400)
			expect(await alone.json()).toEqual({
				error: { code: 'INVALID_TAKEOUT', message: HTML_HISTORY },
			})
		})

		it('keeps a recognized file that cannot be read apart from an unrecognized one', async () => {
			const user = await newUser()

			const doubled = zipSync({
				[`${ROOT}/subscriptions/subscriptions.csv`]: strToU8('Channel ID\n'),
				'other/subscriptions/subscriptions.csv': strToU8('Channel ID\n'),
			})

			const response = await ask(doubled, user)

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code: 'INVALID_TAKEOUT' } })
		})

		it('enforces the upload size cap, and frees the user for the next request', async () => {
			const user = await newUser()

			const tooLarge = await call({
				handler: preview,
				path: '/api/imports/preview',
				body: '{}',
				user,
				headers: { 'Content-Length': String(BODY_LIMITS.history + 1) },
			})

			const next = await ask('<opml><body/></opml>', user)

			expect(tooLarge.status).toBe(413)
			expect(next.status).toBe(200)
		})
	})
})
