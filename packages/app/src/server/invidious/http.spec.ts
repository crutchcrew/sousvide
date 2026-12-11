import { describe, expect, it, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import { userFactory } from '#tests/factories/user'

import { HttpError } from '../http'
import { INVIDIOUS_JSON, invidiousOptions, invidiousRoute } from './http'

const anonymous = { locals: { user: null } }

describe('http', () => {
	it('disabled routes return JSON 404 before running their handler', async () => {
		const handler = invidiousRoute({ access: 'open' }, () => {
			throw new Error('must not run')
		})

		const response = await handler(anonymous, false)
		expect(response.status).toBe(404)
		expect(await response.json()).toEqual({ error: 'Not found' })
		expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
	})

	it('open routes are anonymous and instance routes follow instance access', async () => {
		const open = invidiousRoute({ access: 'open' }, () =>
			Response.json({ ok: true }, INVIDIOUS_JSON),
		)

		const instance = invidiousRoute({ access: 'instance' }, () =>
			Response.json({ ok: true }, INVIDIOUS_JSON),
		)

		const openResponse = await open(anonymous, true, false)
		expect(openResponse.status).toBe(200)
		const publicResponse = await instance(anonymous, true, true)
		expect(publicResponse.status).toBe(200)
		const denied = await instance(anonymous, true, false)
		expect(denied.status).toBe(403)
		expect(await denied.json()).toEqual({ error: 'Sign in required' })
		expect(denied.headers.get('Access-Control-Allow-Origin')).toBe('*')
		const signedIn = await instance({ locals: { user: userFactory.build() } }, true, false)
		expect(signedIn.status).toBe(200)
	})

	it('maps HTTP errors to upstream errors and conceals unexpected errors', async () => {
		const expected = invidiousRoute({ access: 'open' }, () => {
			throw new HttpError(422, 'INVALID', 'Bad input')
		})

		const response = await expected(anonymous, true)
		expect(response.status).toBe(422)
		expect(await response.json()).toEqual({ error: 'Bad input' })

		const logging = spyOn(invariant, 'error').mockImplementation(() => {
			/* Silence expected errors during this assertion. */
		})

		const error = new Error('private detail')

		try {
			const unexpected = invidiousRoute({ access: 'open' }, async () => {
				await Promise.resolve()
				throw error
			})

			const failure = await unexpected(anonymous, true)
			expect(failure.status).toBe(500)
			expect(await failure.json()).toEqual({ error: 'Internal server error' })
			expect(logging).toHaveBeenCalledWith('[invidious]', error)
		} finally {
			logging.mockRestore()
		}
	})

	it('adds CORS to arbitrary handler responses', async () => {
		const handler = invidiousRoute({ access: 'open' }, () =>
			Response.redirect('https://example.test'),
		)

		const response = await handler(anonymous, true)
		expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
		expect(response.status).toBe(302)
	})

	it('JSON and preflight carry the compatibility headers', () => {
		const response = Response.json({}, { ...INVIDIOUS_JSON, status: 201 })
		expect(response.status).toBe(201)
		expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
		const preflight = invidiousOptions(anonymous, true)
		expect(preflight.status).toBe(204)
		expect(Object.fromEntries(preflight.headers)).toEqual({
			'access-control-allow-origin': '*',
			'access-control-allow-methods': 'GET, POST, DELETE, PATCH, OPTIONS',
			'access-control-allow-headers': 'Authorization, Content-Type',
			'access-control-max-age': '86400',
		})
		expect(invidiousOptions(anonymous, false).status).toBe(404)
	})
})
