import { describe, expect, it, spyOn } from 'bun:test'

import { strToU8, zipSync } from 'fflate'

import * as files from '#/features/import/server/file'

import { POST } from './[kind]'
import { ask, call, channelId, EMPTY_UPLOAD, library, newUser, ROOT } from './_fixtures'
import { POST as preview } from './preview'

describe('file-first import cancellation', () => {
	describe('a file chosen in place of one still being read', () => {
		it('stops the read it replaces and is itself read, not turned away', async () => {
			const user = await newUser()
			const started = Promise.withResolvers<undefined>()
			let calls = 0

			const parse = spyOn(files, 'parseUpload').mockImplementation(async (_upload, signal) => {
				calls += 1

				if (calls > 1) {
					return EMPTY_UPLOAD
				}

				started.resolve()
				await new Promise((resolve) => {
					signal?.addEventListener('abort', resolve)
				})
				signal?.throwIfAborted()

				return EMPTY_UPLOAD
			})

			try {
				const replaced = ask('<opml><body/></opml>', user)
				await started.promise

				const replacement = await ask('<opml><body/></opml>', user)
				const replacedResponse = await replaced

				expect(replacedResponse.status).toBe(499)
				expect(replacement.status).toBe(200)
			} finally {
				parse.mockRestore()
			}
		})

		it('waits for a read that cannot be stopped, then reads the replacement', async () => {
			const user = await newUser()
			const started = Promise.withResolvers<undefined>()
			const finished: string[] = []
			let calls = 0

			// A synchronous parse of a big file: it ignores the signal and ends when it ends.
			const parse = spyOn(files, 'parseUpload').mockImplementation(async () => {
				calls += 1
				const mine = calls

				if (mine === 1) {
					started.resolve()
					await new Promise((resolve) => {
						setTimeout(resolve, 250)
					})
				}

				finished.push(String(mine))

				return EMPTY_UPLOAD
			})

			try {
				const first = ask('<opml><body/></opml>', user)
				await started.promise

				const replacement = await ask('<opml><body/></opml>', user)
				await first

				expect(replacement.status).toBe(200)
				expect(finished).toEqual(['1', '2'])
			} finally {
				parse.mockRestore()
			}
		})
	})

	describe('a client that leaves', () => {
		it('lets go of the user at once, so the replacement file is not turned away', async () => {
			const user = await newUser()
			const controller = new AbortController()
			const started = Promise.withResolvers<undefined>()

			// A read that takes as long as the client stays, and stops when told.
			const parse = spyOn(files, 'parseUpload').mockImplementation(async (_upload, signal) => {
				started.resolve()
				await new Promise((resolve) => {
					signal?.addEventListener('abort', resolve)
				})
				signal?.throwIfAborted()

				return EMPTY_UPLOAD
			})

			try {
				const first = call({
					handler: preview,
					path: '/api/imports/preview',
					body: '<opml><body/></opml>',
					user,
					signal: controller.signal,
				})

				await started.promise
				controller.abort()

				const abandoned = await first
				parse.mockRestore()
				const replacement = await ask('<opml><body/></opml>', user)

				expect(abandoned.status).toBe(499)
				expect(replacement.status).toBe(200)
			} finally {
				parse.mockRestore()
			}
		})

		it('stops reading a big file on a timer abort, as a real client leaving would', async () => {
			const user = await newUser()
			const controller = new AbortController()

			const entries = Array.from({ length: 300_000 }, (_, index) => ({
				header: 'YouTube',
				title: `t${index}`,
				titleUrl: `https://www.youtube.com/watch?v=${String(index).padStart(10, '0')}A`,
				time: '2026-10-01T10:00:00.000Z',
			}))

			const history = strToU8(JSON.stringify(entries))
			const archive = zipSync({ [`${ROOT}/history/watch-history.json`]: history }, { level: 0 })

			// The abort is a timer, which only runs if the read gives the event loop a turn.
			setTimeout(() => {
				controller.abort()
			}, 30)

			const started = performance.now()

			const response = await call({
				handler: preview,
				path: '/api/imports/preview',
				body: archive,
				user,
				signal: controller.signal,
			})

			expect(response.status).toBe(499)
			expect(performance.now() - started).toBeLessThan(1500)
		})

		it('stops the legacy history upload for a client that left, before saving anything', async () => {
			const user = await newUser()
			const before = library(user.id)

			const response = await call({
				handler: POST,
				path: '/api/imports/history',
				kind: 'history',
				body: JSON.stringify([
					{
						header: 'YouTube',
						titleUrl: 'https://www.youtube.com/watch?v=abcdefghijA',
						time: '2026-10-01T10:00:00Z',
					},
				]),
				user,
				signal: AbortSignal.abort(),
			})

			expect(response.status).toBe(499)
			expect(library(user.id)).toEqual(before)
		})

		it('stops an import before it saves anything, with the cancellation answer', async () => {
			const user = await newUser()
			const controller = new AbortController()
			controller.abort()

			const before = library(user.id)

			const response = await call({
				handler: POST,
				path: '/api/imports/auto?types=subscriptions',
				kind: 'auto',
				body: JSON.stringify({ subscriptions: [channelId] }),
				user,
				signal: controller.signal,
			})

			expect(response.status).toBe(499)
			expect(library(user.id)).toEqual(before)
		})
	})
})
