import { describe, expect, it } from 'bun:test'

import type { APIRoute } from 'astro'
import { eq } from 'drizzle-orm'

import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { PATCH } from './preferences'

type Json = string | number | boolean | Json[] | { [key: string]: Json }

describe('PATCH /api/account/preferences', () => {
	describeAuthz([{ method: 'PATCH', path: '/api/account/preferences', handler: PATCH }])

	const ORIGIN = 'http://localhost'

	async function send(
		body: string | URLSearchParams,
		headers: Record<string, string> = {},
		credential: 'bearer' | 'cookie' = 'cookie',
	) {
		const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
		const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })
		const user = toUser(row)

		const request = new Request(`${ORIGIN}/api/account/preferences`, {
			method: 'PATCH',
			headers: { Origin: ORIGIN, ...headers },
			body,
		})

		const context = apiContextStub(request, {
			locals: credential === 'bearer' ? { user, credential, sessionId: null } : { user },
		})

		const handler: APIRoute = PATCH
		const response = await handler(context)
		const cookies = [...context.cookies.headers()].map((header) => header.split(';')[0])

		return { response, cookies, userId: id, setCookie: response.headers.get('Set-Cookie') }
	}

	async function patch(body: Json) {
		const sent = await send(JSON.stringify(body), { 'content-type': 'application/json' })

		return sent
	}

	describe('appearance', () => {
		it('saves the color scheme on the account and refreshes the cookie', async () => {
			const { response, cookies, userId } = await patch({ colorScheme: 'dark' })

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({ colorScheme: 'dark' })
			expect(cookies).toEqual(['sousvide:scheme=dark'])

			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()
			expect(row?.preferences).toMatchObject({ colorScheme: 'dark', seekStep: 10 })
		})

		it('sets no cookie for a bearer caller, but saves the scheme, uncached', async () => {
			const { response, cookies, setCookie } = await send(
				JSON.stringify({ colorScheme: 'dark' }),
				{ 'content-type': 'application/json' },
				'bearer',
			)

			expect(response.status).toBe(200)
			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(await response.json()).toMatchObject({ colorScheme: 'dark' })
			expect(cookies).toEqual([])
			expect(setCookie).toBeNull()
		})

		it('rejects an unknown scheme', async () => {
			const { response, cookies } = await patch({ colorScheme: 'sepia' })

			expect(response.status).toBe(400)
			expect(cookies).toEqual([])
		})
	})

	describe('history preferences', () => {
		it('saves watch history and watch progress, and returns them', async () => {
			const { response, userId } = await patch({
				watchHistory: false,
				savePlayerPosition: false,
			})

			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({
				watchHistory: false,
				savePlayerPosition: false,
			})
			expect(row?.preferences).toMatchObject({ watchHistory: false, savePlayerPosition: false })
		})

		it('changes one without touching the other, and rejects values other than true or false', async () => {
			const { response, userId } = await patch({ savePlayerPosition: false })
			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()
			const { response: bad } = await patch({ watchHistory: 'off' })

			expect(response.status).toBe(200)
			expect(row?.preferences).toMatchObject({ watchHistory: true, savePlayerPosition: false })
			expect(bad.status).toBe(400)
		})
	})

	describe('playback diagnostics preference', () => {
		it('saves an explicit opt-in', async () => {
			const { response, userId } = await patch({ playbackDiagnostics: true })
			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({ playbackDiagnostics: true })
			expect(row?.preferences.playbackDiagnostics).toBe(true)
		})

		it('accepts an explicit opt-out', async () => {
			const { response } = await patch({ playbackDiagnostics: false })

			expect(await response.json()).toMatchObject({ playbackDiagnostics: false })
		})

		it('rejects values other than true or false', async () => {
			const { response } = await patch({ playbackDiagnostics: 'yes' })

			expect(response.status).toBe(400)
		})

		it('fills the default when reading an older preferences blob', async () => {
			const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
			const row = await userRowFactory.transient({ db }).create({ id, username: `older-${id}` })
			Reflect.deleteProperty(row.preferences, 'playbackDiagnostics')

			expect(toUser(row).preferences.playbackDiagnostics).toBe(false)
		})
	})

	describe('show dislikes preference', () => {
		it('saves the choice on the account', async () => {
			const { response, userId } = await patch({ showDislikes: false })
			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({ showDislikes: false })
			expect(row?.preferences.showDislikes).toBe(false)
		})

		it('fills the default when reading an older preferences blob', async () => {
			const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
			const row = await userRowFactory.transient({ db }).create({ id, username: `older-${id}` })
			Reflect.deleteProperty(row.preferences, 'showDislikes')

			expect(toUser(row).preferences.showDislikes).toBe(true)
		})
	})

	describe('DeArrow preferences', () => {
		it('saves the posted switches and leaves the others at their defaults', async () => {
			const { response, userId } = await patch({ dearrowTitles: false, dearrowCasual: true })
			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()
			const expected = { dearrowTitles: false, dearrowThumbnails: true, dearrowCasual: true }

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject(expected)
			expect(row?.preferences).toMatchObject(expected)
		})

		it('fills the defaults when reading an older preferences blob', async () => {
			const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
			const row = await userRowFactory.transient({ db }).create({ id, username: `older-${id}` })

			for (const key of ['dearrowTitles', 'dearrowThumbnails', 'dearrowCasual']) {
				Reflect.deleteProperty(row.preferences, key)
			}

			expect(toUser(row).preferences).toMatchObject({
				dearrowTitles: true,
				dearrowThumbnails: true,
				dearrowCasual: false,
			})
		})
	})

	describe('hide AI-generated channels preference', () => {
		it('saves the choice on the account', async () => {
			const { response, userId } = await patch({ hideAiChannels: false })
			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({ hideAiChannels: false })
			expect(row?.preferences.hideAiChannels).toBe(false)
		})

		it('rejects values other than true or false', async () => {
			const { response } = await patch({ hideAiChannels: 'yes' })

			expect(response.status).toBe(400)
		})

		it('fills the default of true when reading an older preferences blob', async () => {
			const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
			const row = await userRowFactory.transient({ db }).create({ id, username: `older-${id}` })
			Reflect.deleteProperty(row.preferences, 'hideAiChannels')

			expect(toUser(row).preferences.hideAiChannels).toBe(true)
		})
	})

	describe('search suggestions preference', () => {
		it('saves the choice on the account', async () => {
			const { response, userId } = await patch({ searchSuggestions: false })
			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({ searchSuggestions: false })
			expect(row?.preferences.searchSuggestions).toBe(false)
		})
	})

	describe('hide watched preference', () => {
		it('saves the choice on the account', async () => {
			const { response, userId } = await patch({ hideWatched: true })
			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject({ hideWatched: true })
			expect(row?.preferences.hideWatched).toBe(true)
		})
	})

	describe('native preferences', () => {
		it('saves onboarded, a captions array, a speed and a flat SponsorBlock field, and returns them', async () => {
			const { response, userId } = await patch({
				onboarded: true,
				captions: ['en', 'pt-BR'],
				speed: 1.25,
				autoplay: false,
				sponsorblock_sponsor_button: false,
			})

			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

			const expected = {
				onboarded: true,
				captions: ['en', 'pt-BR'],
				speed: 1.25,
				autoplay: false,
			}

			expect(response.status).toBe(200)
			expect(await response.json()).toMatchObject(expected)
			expect(row?.preferences).toMatchObject(expected)
			expect(row?.preferences.sponsorblockCategories.sponsor.button).toBe(false)
		})

		it('turns captions off with an empty array', async () => {
			const { response } = await patch({ captions: [] })

			expect(await response.json()).toMatchObject({ captions: [] })
		})

		it.each([
			['a non-object body', ['speed']],
			['an empty object', {}],
			['a bad caption in the array', { captions: ['english!'] }],
			[
				'more than 8 captions',
				{ captions: ['aa', 'bb', 'cc', 'dd', 'ee', 'ff', 'gg', 'hh', 'ii'] },
			],
			['a number for a boolean', { onboarded: 1 }],
			['the string a form would send for a boolean', { onboarded: 'true' }],
			['comma-separated captions', { captions: 'en,pt-BR' }],
			['an unknown speed', { speed: 3 }],
			['a speed between the steps', { speed: 1.1 }],
			['a speed as a string', { speed: '1.25' }],
		])('rejects %s', async (_name, body) => {
			const { response } = await patch(body)

			expect(response.status).toBe(400)
		})

		it('refuses a form body with 400 INVALID_JSON and saves nothing', async () => {
			const { response, userId } = await send(new URLSearchParams({ colorScheme: 'dark' }))
			const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code: 'INVALID_JSON' } })
			expect(row?.preferences.colorScheme).not.toBe('dark')
		})

		it('answers 413 for a body over the cap', async () => {
			const { response } = await patch({ captions: ['en'], padding: 'x'.repeat(4096) })

			expect(response.status).toBe(413)
		})
	})
})
