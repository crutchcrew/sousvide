/**
 * Shared authorization cases for route tests. A route's test file calls `describeAuthz` once with
 * the methods it exports, and gets the access checks every route owes:
 * - anonymous in private mode: the central gate (`anonymousDenial`) answers 401;
 * - anonymous in public mode: the gate lets it through, and the handler answers 401 itself;
 * - another user's playlist (`playlistParam` routes): 404, the playlist stays untouched, and an
 *   unknown playlist looks the same.
 * `open` routes (nothing personal) instead stay reachable without signing in once the instance is
 * public. Handlers run against the default database, which outlives a run, so every row gets a
 * fresh id.
 */

import { beforeAll, describe, expect, it } from 'bun:test'

import type { APIRoute } from 'astro'
import { eq } from 'drizzle-orm'

import { db } from '#/server/db'
import { playlistsTable } from '#/server/db/schema/library'
import { anonymousDenial } from '#/server/policy'
import type { User } from '#/server/user'
import { playlistFactory } from '#tests/factories/playlist'
import { userRowFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

const ORIGIN = 'http://localhost'

export interface AuthzCase {
	method: string
	/** Request path; `:playlist` is replaced by the playlist id on `playlistParam` routes. */
	path: string
	handler: APIRoute
	params?: Record<string, string>
	/** Route params key that carries the playlist id. Marks an owner-only playlist route. */
	playlistParam?: string
	/** Nothing personal: reachable without signing in once the instance is public. Answers 400 to a bad id. */
	open?: boolean
}

function id(): string {
	return crypto.randomUUID().replaceAll('-', '').slice(0, 16)
}

async function createUser(): Promise<User> {
	const userId = id()

	const user = await userRowFactory
		.transient({ db })
		.create({ id: userId, username: `user-${userId}` })

	return user
}

function bind(c: AuthzCase, playlistId: string) {
	const params = { ...c.params }

	if (c.playlistParam !== undefined && c.playlistParam !== '') {
		params[c.playlistParam] = playlistId
	}

	const path = c.path.replace(':playlist', playlistId)

	return { path, params }
}

function call(c: AuthzCase, playlistId: string, user: User | null): Response | Promise<Response> {
	const { path, params } = bind(c, playlistId)
	const request = new Request(`${ORIGIN}${path}`, { method: c.method, headers: { Origin: ORIGIN } })

	return c.handler(apiContextStub(request, { params, locals: { user } }))
}

function denial(c: AuthzCase, playlistId: string, who: { user: User | null; publicMode: boolean }) {
	const { path } = bind(c, playlistId)
	const request = new Request(`${ORIGIN}${path}`, { method: c.method, headers: { Origin: ORIGIN } })

	return anonymousDenial({ request, url: new URL(request.url), ...who })
}

/** Registers the anonymous (both access modes) and other-user cases for the given route methods. */
export function describeAuthz(cases: AuthzCase[]): void {
	const fixture = Promise.withResolvers<{ owner: User; other: User; playlistId: string }>()

	describe('authorization', () => {
		beforeAll(async () => {
			const [owner, other] = await Promise.all([createUser(), createUser()])

			const playlist = await playlistFactory
				.transient({ db })
				.create({ id: id(), userId: owner.id, title: 'Private' })

			fixture.resolve({ owner, other, playlistId: playlist.id })
		})

		describe.each(cases)('$method $path', (c) => {
			it('private mode: anonymous requests are denied by the gate (401)', async () => {
				const { owner } = await fixture.promise
				expect(denial(c, 'x', { user: null, publicMode: false })?.status).toBe(401)
				expect(denial(c, 'x', { user: owner, publicMode: false })).toBeNull()
			})

			if (c.open === true) {
				it('public mode: reachable without signing in', async () => {
					expect(denial(c, 'x', { user: null, publicMode: true })).toBeNull()
					const response = await call(c, 'x', null)
					expect(response.status).toBe(400)
				})

				return
			}

			it('public mode: the handler itself answers anonymous requests with 401', async () => {
				expect(denial(c, 'x', { user: null, publicMode: true })).toBeNull()
				const response = await call(c, 'x', null)
				expect(response.status).toBe(401)
			})

			if (c.playlistParam !== undefined && c.playlistParam !== '') {
				it("another user's playlist is a 404 and stays untouched", async () => {
					const { owner, other, playlistId } = await fixture.promise

					for (const publicMode of [false, true]) {
						expect(denial(c, playlistId, { user: other, publicMode })).toBeNull()
					}

					const response = await call(c, playlistId, other)
					expect(response.status).toBe(404)

					const row = db
						.select()
						.from(playlistsTable)
						.where(eq(playlistsTable.id, playlistId))
						.get()

					expect(row).toMatchObject({ id: playlistId, userId: owner.id, title: 'Private' })
				})

				it('an unknown playlist looks the same as one owned by someone else', async () => {
					const { other } = await fixture.promise
					const response = await call(c, id(), other)
					expect(response.status).toBe(404)
				})
			}
		})
	})
}
