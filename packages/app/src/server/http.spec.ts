import { describe, expect, it } from 'bun:test'

import { type } from 'arktype'

import { userFactory } from '#tests/factories/user'

import { created, HttpError, json, noContent, parseJson, route } from './http'
import type { User } from './user'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeLocals(testUser: User | null) {
	return { user: testUser }
}

/** The error a pending call rejects with, or `null` if it resolves. */
async function rejection<Result>(pending: Promise<Result>): Promise<Error | null> {
	try {
		await pending

		return null
	} catch (error) {
		return error instanceof Error ? error : null
	}
}

/** Minimal context shape accepted by route(). */
function ctx(opts: {
	request?: Request
	params?: Record<string, string | undefined>
	user?: ReturnType<typeof makeLocals>['user']
}) {
	return {
		request: opts.request ?? new Request('http://localhost/'),
		params: opts.params ?? {},
		locals: makeLocals(opts.user ?? null),
	}
}

const testUser = userFactory.build({ displayName: 'Test user' })

// ---------------------------------------------------------------------------
// json()
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// parseJson()
// ---------------------------------------------------------------------------

const schema = type({ name: 'string' }).onUndeclaredKey('delete')

describe('http helpers', () => {
	describe('json', () => {
		it('returns 200 by default', () => {
			const res = json({ ok: true })
			expect(res.status).toBe(200)
			expect(res.headers.get('content-type')).toContain('application/json')
		})

		it('passes custom status', () => {
			expect(json({}, 201).status).toBe(201)
		})
	})

	describe('created', () => {
		it('answers 201 with the resource and its Location', async () => {
			const response = created({ id: 'abc' }, '/api/playlists/abc')

			expect({
				status: response.status,
				location: response.headers.get('location'),
				body: await response.json(),
			}).toEqual({ status: 201, location: '/api/playlists/abc', body: { id: 'abc' } })
		})
	})

	describe('noContent', () => {
		it('answers 204 without a body', async () => {
			const response = noContent()

			expect({ status: response.status, body: await response.text() }).toEqual({
				status: 204,
				body: '',
			})
		})
	})

	// ---------------------------------------------------------------------------
	// The route wrapper
	// ---------------------------------------------------------------------------

	describe('route', () => {
		it('passes through a successful response', async () => {
			const handler = route.public(() => json({ ok: true }))
			const res = await handler(ctx({}))
			expect(res.status).toBe(200)
			expect(await res.json()).toEqual({ ok: true })
		})

		it('maps HttpError to the error shape with its status', async () => {
			const handler = route.public(() => {
				throw new HttpError(422, 'INVALID', 'bad input')
			})

			const res = await handler(ctx({}))
			expect(res.status).toBe(422)
			expect(await res.json()).toEqual({ error: { code: 'INVALID', message: 'bad input' } })
		})

		it('unknown errors return 500 without leaking the message', async () => {
			const handler = route.public(() => {
				throw new Error('secret internal detail')
			})

			const res = await handler(ctx({}))
			expect(res.status).toBe(500)
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const body = (await res.json()) as { error: { code: string; message: string } }

			expect(body.error).toMatchObject({
				code: 'INTERNAL_ERROR',
				// oxlint-disable-next-line typescript/no-unsafe-assignment
				message: expect.not.stringContaining('secret internal detail'),
			})
		})

		it('hands a null user through', async () => {
			const handler = route.public(({ locals }) => json({ user: locals.user }))
			const res = await handler(ctx({ user: null }))
			expect(await res.json()).toEqual({ user: null })
		})
	})

	describe('route.authorized', () => {
		const admin = userFactory.build({ role: 'admin' })

		it('answers 401 without a user and never runs the handler', async () => {
			let ran = false

			const handler = route.authorized('user', () => {
				ran = true

				return json({})
			})

			const res = await handler(ctx({ user: null }))
			expect(res.status).toBe(401)
			expect(await res.json()).toEqual({
				error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue' },
			})
			expect(ran).toBe(false)
		})

		it('answers 403 for a non-admin on an admin route', async () => {
			const handler = route.authorized('admin', () => json({}))
			const res = await handler(ctx({ user: testUser }))
			expect(res.status).toBe(403)
			expect(await res.json()).toMatchObject({ error: { code: 'FORBIDDEN' } })
		})

		it('passes the typed user and the original context to the handler', async () => {
			const handler = route.authorized('admin', ({ user, params }) =>
				json({ id: user.id, role: user.role, slug: params.slug }),
			)

			const res = await handler({ ...ctx({ user: admin }), params: { slug: 'x' } })
			expect(await res.json()).toEqual({ id: admin.id, role: 'admin', slug: 'x' })
		})

		it('any signed-in user passes a user route, and thrown HttpErrors are mapped', async () => {
			const handler = route.authorized('user', ({ user }) => {
				throw new HttpError(404, 'GONE', user.id)
			})

			const res = await handler(ctx({ user: testUser }))
			expect(res.status).toBe(404)
		})
	})

	describe('parseJson', () => {
		it('returns parsed data for a valid body', async () => {
			const request = new Request('http://localhost/', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name: 'Alice' }),
			})

			expect(await parseJson(request, schema, { maxBytes: 1024 })).toEqual({ name: 'Alice' })
		})

		it('strips undeclared keys and preserves the legacy type error message', async () => {
			const validRequest = new Request('http://localhost/', {
				method: 'POST',
				body: JSON.stringify({ name: 'Alice', extra: true }),
			})

			expect(await parseJson(validRequest, schema, { maxBytes: 1024 })).toEqual({ name: 'Alice' })

			const invalidRequest = new Request('http://localhost/', {
				method: 'POST',
				body: JSON.stringify({ name: 42 }),
			})

			// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
			const error = (await parseJson(invalidRequest, schema, { maxBytes: 1024 }).catch(
				// oxlint-disable-next-line eslint/no-shadow
				(error) => error,
			)) as HttpError

			expect(error.message).toBe('Invalid input: expected string, received number')
		})

		it('throws 400 for invalid JSON', async () => {
			const request = new Request('http://localhost/', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: '{ not json }',
			})

			// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
			const err = (await parseJson(request, schema, { maxBytes: 1024 }).catch(
				(error) => error,
			)) as HttpError

			expect(err).toBeInstanceOf(HttpError)

			expect(err).toMatchObject({ status: 400, code: 'INVALID_JSON' })
		})

		it('throws 400 when the schema does not match', async () => {
			const request = new Request('http://localhost/', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name: 42 }),
			})

			// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
			const err = (await parseJson(request, schema, { maxBytes: 1024 }).catch(
				(error) => error,
			)) as HttpError

			expect(err).toBeInstanceOf(HttpError)

			expect(err).toMatchObject({ status: 400, code: 'INVALID_BODY' })
		})

		it('names a missing key in its message', async () => {
			const request = new Request('http://localhost/', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({}),
			})

			const error = await rejection(parseJson(request, schema, { maxBytes: 1024 }))

			expect(error).toBeInstanceOf(HttpError)
			expect(error).toMatchObject({
				status: 400,
				code: 'INVALID_BODY',
				message: 'name must be a string (was missing)',
			})
		})

		it('throws 413 when Content-Length exceeds maxBytes', async () => {
			const request = new Request('http://localhost/', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'content-length': '2000' },
				body: JSON.stringify({ name: 'Alice' }),
			})

			// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
			const err = (await parseJson(request, schema, { maxBytes: 100 }).catch(
				(error) => error,
			)) as HttpError

			expect(err).toBeInstanceOf(HttpError)

			expect(err).toMatchObject({ status: 413, code: 'BODY_TOO_LARGE' })
		})
	})
})
