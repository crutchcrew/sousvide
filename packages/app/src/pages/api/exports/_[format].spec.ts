import { afterAll, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { record } from '#/features/import/server/formats/common'
import { EXPORT_FORMATS } from '#/lib/exports'
import { describeAuthz } from '#tests/helpers/authz'

import { ask, confirm, events, newUser } from '../imports/_fixtures'
import * as warm from '../imports/_warm'
import { GET as handler } from './[format]'
import { exported, seed, stored } from './_fixtures'

describe('GET /api/exports/[format]', () => {
	let warming: Mock<typeof warm.warmAfterImport>

	beforeAll(() => {
		/* Warming fetches from YouTube; none of these tests is about that. */
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
	})

	afterAll(() => {
		warming.mockRestore()
	})

	describeAuthz(
		Object.keys(EXPORT_FORMATS).map((format) => ({
			method: 'GET',
			path: `/api/exports/${format}`,
			handler,
			params: { format },
		})),
	)

	it.each(Object.keys(EXPORT_FORMATS))('%s downloads as a file no cache keeps', async (format) => {
		const response = await exported(await newUser(), format)
		await response.body?.cancel()

		expect(response.status).toBe(200)
		expect(response.headers.get('Cache-Control')).toBe('no-store')
		expect(response.headers.get('Content-Disposition')).toMatch(/^attachment; filename="[\w.-]+"$/u)
	})

	it.each(['unknown', 'constructor', ''])('answers 404 for the format “%s”', async (format) => {
		const response = await exported(await newUser(), format)

		expect(response.status).toBe(404)
		expect(await response.json()).toMatchObject({ error: { code: 'UNKNOWN_EXPORT' } })
	})

	it.each(['', ',', 'nothing', 'subscriptions,nothing'])(
		'answers 400 for the types “%s”',
		async (types) => {
			const response = await exported(await newUser(), 'sousvide', types)

			expect(response.status).toBe(400)
			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(await response.json()).toMatchObject({ error: { code: 'NO_TYPES_SELECTED' } })
		},
	)

	it('a sousvide backup with some kinds of data imports as those only', async () => {
		const [owner, other] = await Promise.all([newUser(), newUser()])
		seed(owner.id)

		const response = await exported(owner, 'sousvide', 'history,subscriptions')
		const backup = await response.text()
		const document = record(JSON.parse(backup))

		expect(Object.keys(document)).toEqual([
			'format',
			'version',
			'exportedAt',
			'subscriptions',
			'history',
		])

		const asked = await ask(backup, other)

		expect(await asked.json()).toMatchObject({
			format: 'sousvide',
			counts: { subscriptions: 1, playlists: 0, history: 4 },
			errors: [],
		})

		await events(await confirm({ body: backup, user: other, types: 'subscriptions,history' }))

		const { subscriptions, history } = stored(owner.id)

		expect(stored(other.id)).toMatchObject({
			subscriptions,
			history,
			playlists: [],
			watchLater: [],
			liked: [],
			ratings: [],
		})
	})
})
