import { afterAll, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { channelId, confirm, events, INVIDIOUS, library, newUser, TAKEOUT } from './_fixtures'
import * as warm from './_warm'

describe('POST /api/imports/auto', () => {
	let warming: Mock<typeof warm.warmAfterImport>

	beforeAll(() => {
		/* Warming fetches from YouTube; none of these tests is about that. */
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
	})

	afterAll(() => {
		warming.mockRestore()
	})

	describe('the choice', () => {
		it('refuses an empty or unknown choice before reading the file, and saves nothing', async () => {
			const user = await newUser()
			const before = library(user.id)

			for (const types of ['', 'subscriptions,nonsense', 'everything']) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const response = await confirm({ body: INVIDIOUS, user, types })
				// oxlint-disable-next-line eslint/no-await-in-loop
				const body = await response.json()

				expect(response.status).toBe(400)
				expect(body).toMatchObject({ error: { code: 'NO_TYPES_SELECTED' } })
			}

			expect(library(user.id)).toEqual(before)
		})

		it('does not read the file at all when the choice is invalid', async () => {
			const user = await newUser()
			let pulled = 0

			const body = new ReadableStream<Uint8Array>({
				pull(controller) {
					pulled += 1
					controller.enqueue(new Uint8Array(1024))
				},
			})

			const response = await confirm({ body, user, types: '' })

			expect(response.status).toBe(400)
			// A stream is primed once when the request is made; reading the file would pull on and on.
			expect(pulled).toBeLessThanOrEqual(1)
		})

		it('refuses a kind the file does not hold, judged from the bytes of this request', async () => {
			const user = await newUser()
			const before = library(user.id)

			// A preview of some other file may have said history was there; this upload has none.
			const response = await confirm({
				body: JSON.stringify({ subscriptions: [channelId] }),
				user,
				types: 'subscriptions,history',
			})

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code: 'TYPE_NOT_IN_FILE' } })
			expect(library(user.id)).toEqual(before)
		})
	})

	describe('saving', () => {
		it('writes only the chosen kinds', async () => {
			const user = await newUser()
			const before = library(user.id)
			const response = await confirm({ body: INVIDIOUS, user, types: 'subscriptions,history' })
			const [result] = await events(response)
			const after = library(user.id)

			expect(response.headers.get('Content-Type')).toBe('application/x-ndjson')
			expect(result).toMatchObject({
				type: 'result',
				result: {
					format: 'Invidious',
					sections: {
						subscriptions: { added: 2 },
						playlists: { added: 0, existing: 0, skipped: 0 },
						history: { added: 2, skipped: 1 },
					},
				},
			})
			expect([after.subscriptions, after.history, after.playlists]).toEqual([
				2,
				2,
				before.playlists,
			])
		})

		it('imports one kind alone, and a repeat finds it already there', async () => {
			const user = await newUser()
			const first = await events(await confirm({ body: INVIDIOUS, user, types: 'playlists' }))
			const second = await events(await confirm({ body: INVIDIOUS, user, types: 'playlists' }))

			expect(first[0]).toMatchObject({
				result: { sections: { playlists: { added: 2, playlists: 1 } } },
			})
			expect(second[0]).toMatchObject({
				result: { sections: { playlists: { added: 0, existing: 2 } } },
			})
			expect(library(user.id)).toMatchObject({ subscriptions: 0, history: 0, playlists: 1 })
		})

		it('imports from a Takeout ZIP, only what was chosen', async () => {
			const user = await newUser()
			const [result] = await events(await confirm({ body: TAKEOUT, user, types: 'playlists' }))

			expect(result).toMatchObject({
				result: {
					format: 'Google Takeout',
					sections: { subscriptions: { added: 0 }, playlists: { added: 1, playlists: 1 } },
				},
			})
			expect(library(user.id)).toMatchObject({ subscriptions: 0, playlists: 1 })
		})

		it('warms the feed only when subscriptions were chosen and found', async () => {
			const user = await newUser()
			warming.mockClear()

			const history = await confirm({ body: INVIDIOUS, user, types: 'history' })
			await history.text()
			expect(warming).not.toHaveBeenCalled()

			const subscriptions = await confirm({ body: INVIDIOUS, user, types: 'subscriptions' })
			await subscriptions.text()
			expect(warming).toHaveBeenCalledTimes(1)
		})
	})

	describe('failing', () => {
		it('reports an unknown format as the typed error and saves nothing', async () => {
			const user = await newUser()
			const response = await confirm({ body: 'not an export', user, types: 'subscriptions' })

			expect(response.status).toBe(422)
			expect(await response.json()).toMatchObject({ error: { code: 'UNRECOGNIZED_FORMAT' } })
		})

		it('stops before saving when the client cancelled', async () => {
			const user = await newUser()
			const controller = new AbortController()
			controller.abort()

			const before = library(user.id)

			const response = await confirm({
				body: INVIDIOUS,
				user,
				types: 'subscriptions',
				signal: controller.signal,
			})

			expect(response.status).toBe(499)
			expect(library(user.id)).toEqual(before)
		})
	})
})
