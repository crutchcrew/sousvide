import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { strToU8, zipSync } from 'fflate'

import * as files from '#/features/import/server/file'
import * as store from '#/features/import/server/store'
import { IMPORT_LIMITS } from '#/server/limits'

import {
	ask,
	channelId,
	confirm,
	EMPTY_UPLOAD,
	events,
	leftoverUploads,
	library,
	newPipeDatabase,
	newUser,
} from './_fixtures'
import * as warm from './_warm'

const freeTubeProfiles = `${JSON.stringify({
	name: 'All Channels',
	subscriptions: [{ id: channelId, name: 'Channel' }],
})}\n`

const freeTubeHistory = `${JSON.stringify({
	videoId: 'abcdefghijk',
	timeWatched: 1_700_000_000_000,
	title: 'Video',
})}\n${JSON.stringify({ videoId: 'lmnopqrstuv', timeWatched: 1_700_000_100_000, title: 'Other' })}\n`

describe('file-first import uploads', () => {
	let warming: Mock<typeof warm.warmAfterImport>

	beforeEach(() => {
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
	})

	afterEach(() => {
		warming.mockRestore()
	})

	describe('NewPipe ZIPs', () => {
		it('reads the database in a ZIP, and counts and imports what it holds', async () => {
			const user = await newUser()

			const archive = zipSync({
				'newpipe.db': await newPipeDatabase(),
				'newpipe.settings': strToU8('{}'),
			})

			const read = await ask(archive, user)
			const found = await read.json()
			const imported = await confirm({ body: archive, user, types: 'playlists,history' })
			const [result] = await events(imported)

			expect(found).toEqual({
				format: 'NewPipe',
				counts: { subscriptions: 1, playlists: 1, history: 1 },
				errors: [],
			})
			expect(result).toMatchObject({ result: { sections: { history: { added: 1 } } } })
			expect(library(user.id)).toMatchObject({ subscriptions: 0, playlists: 1, history: 1 })
		})

		it('says a ZIP without newpipe.db is not recognized, as for any other unknown ZIP', async () => {
			const user = await newUser()
			const response = await ask(zipSync({ 'settings.json': strToU8('{}') }), user)

			expect(response.status).toBe(422)
			expect(await response.json()).toMatchObject({ error: { code: 'UNRECOGNIZED_FORMAT' } })
		})

		it('reports a NewPipe ZIP whose database is damaged as unreadable, not unrecognized', async () => {
			const user = await newUser()

			const damaged = zipSync({
				'newpipe.db': strToU8('SQLite format 3\0 and then nothing sensible'),
			})

			const zeros = zipSync({ 'newpipe.db': new Uint8Array(4) })

			for (const archive of [damaged, zeros]) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const response = await ask(archive, user)
				// oxlint-disable-next-line eslint/no-await-in-loop
				const body = await response.json()

				expect(response.status).toBe(400)
				expect(body).toMatchObject({ error: { code: 'INVALID_TAKEOUT' } })
			}
		})

		it('reports a ZIP that is cut short as unreadable, not unrecognized', async () => {
			const user = await newUser()
			const archive = zipSync({ 'newpipe.db': await newPipeDatabase() })
			const response = await ask(archive.slice(0, -30), user)

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code: 'INVALID_TAKEOUT' } })
		})
	})

	describe('FreeTube files', () => {
		it('recognizes profiles and history by their contents, and imports the one kind a file holds', async () => {
			const user = await newUser()
			const profilesRead = await ask(freeTubeProfiles, user)
			const historyRead = await ask(freeTubeHistory, user)
			const profiles = await profilesRead.json()
			const history = await historyRead.json()
			const imported = await confirm({ body: freeTubeHistory, user, types: 'history' })
			const [result] = await events(imported)

			expect(profiles).toMatchObject({
				format: 'FreeTube',
				counts: { subscriptions: 1, history: 0 },
			})
			expect(history).toMatchObject({
				format: 'FreeTube',
				counts: { subscriptions: 0, history: 2 },
			})
			expect(result).toMatchObject({ result: { sections: { history: { added: 2 } } } })
			expect(library(user.id)).toMatchObject({ history: 2, subscriptions: 0 })
		})
	})

	describe('while another request holds the user', () => {
		it('turns away a second upload while an import runs, preview and import alike, until it is done', async () => {
			const user = await newUser()
			const release = Promise.withResolvers<undefined>()

			const parse = spyOn(files, 'parseUpload').mockImplementation(async () => {
				await release.promise

				return EMPTY_UPLOAD
			})

			try {
				const running = confirm({ body: '<opml><body/></opml>', user, types: 'subscriptions' })

				const read = await ask('<opml><body/></opml>', user)

				const another = await confirm({
					body: '<opml><body/></opml>',
					user,
					types: 'subscriptions',
				})

				expect(read.status).toBe(409)
				expect(another.status).toBe(409)
				expect(await read.json()).toMatchObject({ error: { code: 'IMPORT_IN_PROGRESS' } })

				release.resolve()
				await running
			} finally {
				parse.mockRestore()
			}

			const again = await ask('<opml><body/></opml>', user)

			expect(again.status).toBe(200)
		})

		it('turns away an import while a read runs: only a newer read takes a read’s place', async () => {
			const user = await newUser()
			const release = Promise.withResolvers<undefined>()
			const started = Promise.withResolvers<undefined>()

			const parse = spyOn(files, 'parseUpload').mockImplementation(async () => {
				started.resolve()
				await release.promise

				return EMPTY_UPLOAD
			})

			try {
				const reading = ask('<opml><body/></opml>', user)
				await started.promise

				const importing = await confirm({
					body: '<opml><body/></opml>',
					user,
					types: 'subscriptions',
				})

				expect(importing.status).toBe(409)
				release.resolve()
				await reading
			} finally {
				parse.mockRestore()
			}
		})

		it('refuses with 503 and Retry-After when every processing slot is taken, and recovers', async () => {
			const release = Promise.withResolvers<undefined>()
			const full = Promise.withResolvers<undefined>()
			let processing = 0

			const parse = spyOn(files, 'parseUpload').mockImplementation(async () => {
				processing += 1

				if (processing === IMPORT_LIMITS.concurrentHistory) {
					full.resolve()
				}

				await release.promise

				return EMPTY_UPLOAD
			})

			try {
				const holders = await Promise.all(
					Array.from({ length: IMPORT_LIMITS.concurrentHistory }, newUser),
				)

				const held = holders.map(async (holder) => {
					const response = await ask('<opml><body/></opml>', holder)

					return response
				})

				/* A slot is claimed once the upload is on disk: ask before that, and `late` may get one. */
				await full.promise

				const late = await newUser()
				const refused = await ask('<opml><body/></opml>', late)

				expect(refused.status).toBe(503)
				expect(refused.headers.get('Retry-After')).toBe(`${IMPORT_LIMITS.busyRetryAfterSec}`)
				expect(await refused.json()).toMatchObject({ error: { code: 'IMPORT_BUSY' } })

				release.resolve()
				await Promise.all(held)
			} finally {
				/* The slots are shared by every spec in the process: never leave them taken. */
				release.resolve()
				parse.mockRestore()
			}

			const recovered = await ask('<opml><body/></opml>', await newUser())

			expect(recovered.status).toBe(200)
		})
	})

	describe('failures', () => {
		it('says a failed read added nothing, and a failed save leaves what it had saved', async () => {
			const user = await newUser()
			const read = spyOn(files, 'parseUpload').mockRejectedValue(new Error('disk'))
			const write = spyOn(store, 'importHistory').mockRejectedValue(new Error('disk'))

			try {
				const reading = await ask('<opml><body/></opml>', user)
				read.mockRestore()
				const saving = await confirm({ body: freeTubeHistory, user, types: 'history' })

				expect(reading.status).toBe(500)
				expect(await reading.json()).toMatchObject({
					error: { message: 'Reading the file failed. Nothing was added' },
				})
				expect(saving.status).toBe(500)

				const message = await saving.json()

				expect(JSON.stringify(message)).toContain('Whatever was saved before the error stays')
				expect(JSON.stringify(message)).not.toContain('Nothing was saved')
			} finally {
				read.mockRestore()
				write.mockRestore()
			}
		})
	})

	describe('temporary files', () => {
		it('removes the upload after every outcome: read, unknown, unreadable, refused, failed', async () => {
			const user = await newUser()
			const before = leftoverUploads()
			const controller = new AbortController()
			controller.abort()

			await ask('<opml><body/></opml>', user)
			await ask('not an export', user)
			await ask(zipSync({ 'newpipe.db': new Uint8Array(4) }).slice(0, 40), user)
			await confirm({ body: '<opml><body/></opml>', user, types: 'subscriptions' })
			await confirm({ body: 'not an export', user, types: 'subscriptions' })
			await confirm({ body: freeTubeHistory, user, types: 'subscriptions' })
			await confirm({ body: '{}', user, types: 'history', signal: controller.signal })

			expect(leftoverUploads()).toEqual(before)
		})
	})
})
