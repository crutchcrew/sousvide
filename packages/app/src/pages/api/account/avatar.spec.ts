import { CryptoHasher } from 'bun'
import { afterAll, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { type } from 'arktype'
import type { APIContext } from 'astro'
import { eq } from 'drizzle-orm'
import sharp from 'sharp'

import { getAvatarSource } from '#/server/avatar'
import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { isPublicMode } from '#/server/policy'
import { toUser } from '#/server/user'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { GET as serve } from '../../avatars/[userId]/[etag].webp'
import { DELETE, GET, PUT } from './avatar'

const userId = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const row = await userRowFactory.transient({ db }).create({ id: userId, username: `u-${userId}` })

const user = toUser(row)

function context(request: Request, params: Record<string, string> = {}): APIContext {
	return apiContextStub(request, { params, locals: { user } })
}

function upload(body: BodyInit, query = ''): Response | Promise<Response> {
	const request = new Request(`http://localhost/api/account/avatar${query}`, {
		method: 'PUT',
		body,
	})

	// oxlint-disable-next-line eslint/new-cap
	return PUT(context(request))
}

function importGravatar(email: string): Response | Promise<Response> {
	const request = new Request('http://localhost/api/account/avatar', {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ email }),
	})

	// oxlint-disable-next-line eslint/new-cap
	return PUT(context(request))
}

function load(path: string): Response | Promise<Response> {
	const url = new URL(`http://localhost${path}`)
	const [id = '', file = ''] = url.pathname.split('/').slice(2)

	return serve(
		context(new Request(url), {
			userId: id,
			etag: file.replace('.webp', ''),
		}),
	)
}

describe('avatar routes', () => {
	describeAuthz([
		{ method: 'GET', path: '/api/account/avatar', handler: GET },
		{ method: 'PUT', path: '/api/account/avatar', handler: PUT },
		{ method: 'DELETE', path: '/api/account/avatar', handler: DELETE },
	])

	describe('PUT /api/account/avatar', () => {
		it('refuses a 2.1 MB body with 413 while it streams, before buffering it all', async () => {
			const chunk = new Uint8Array(256 * 1024)
			let sent = 0

			const body = new ReadableStream<Uint8Array>({
				pull(controller) {
					sent += chunk.length
					controller.enqueue(chunk)

					if (sent >= 2.1 * 1024 * 1024) {
						controller.close()
					}
				},
			})

			const response = await upload(body)

			expect(response.status).toBe(413)
			expect(await response.json()).toMatchObject({ error: { code: 'BODY_TOO_LARGE' } })
		})

		it('keeps the source a picture came from: upload by default, Gravatar when the page says so', async () => {
			const png = await sharp({
				create: { width: 40, height: 40, channels: 3, background: '#e76f51' },
			})
				.png()
				.toBuffer()

			await upload(png)
			expect(getAvatarSource(userId)).toBe('upload')

			const labelled = await upload(png, '?source=gravatar')
			expect(labelled.status).toBe(200)
			expect(getAvatarSource(userId)).toBe('gravatar')

			const again = await upload(png, '?source=upload')
			expect(again.status).toBe(200)
			expect(getAvatarSource(userId)).toBe('upload')
		})

		it('refuses an unknown source, and a label never lets a non-image through', async () => {
			const png = await sharp({
				create: { width: 40, height: 40, channels: 3, background: '#2a9d8f' },
			})
				.png()
				.toBuffer()

			await upload(png, '?source=upload')
			const before = getAvatarSource(userId)

			const unknown = await upload(png, '?source=admin')
			const notAnImage = await upload(new TextEncoder().encode('<svg/>'), '?source=gravatar')

			expect(unknown.status).toBe(400)
			expect(await unknown.json()).toMatchObject({ error: { code: 'BAD_REQUEST' } })
			expect(notAnImage.status).toBe(400)
			expect(getAvatarSource(userId)).toBe(before)
		})

		it('refuses a renamed executable', async () => {
			const response = await upload(new TextEncoder().encode('MZ\u0090\0\u0003\0\0\0 not an image'))

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code: 'UNSUPPORTED_IMAGE' } })
		})

		it('stores an upload, serves it immutably in both sizes, and removes it', async () => {
			const png = await sharp({
				create: { width: 90, height: 60, channels: 3, background: '#264653' },
			})
				.png()
				.toBuffer()

			const uploaded = await upload(png)
			expect(uploaded.status).toBe(200)
			const { avatarUrl } = type({ avatarUrl: 'string' }).assert(await uploaded.json())
			expect(avatarUrl).toMatch(new RegExp(`^/avatars/${userId}/[0-9a-f]{16}\\.webp$`, 'u'))

			const large = await load(avatarUrl)
			expect(large.status).toBe(200)
			expect(large.headers.get('Content-Type')).toBe('image/webp')
			expect(large.headers.get('Cache-Control')).toBe(
				isPublicMode() ? 'public, max-age=31536000, immutable' : 'private, no-cache',
			)
			const largeMeta = await sharp(new Uint8Array(await large.arrayBuffer())).metadata()
			expect(largeMeta).toMatchObject({ width: 256, height: 256 })

			const small = await load(`${avatarUrl}?s=64`)
			const smallMeta = await sharp(new Uint8Array(await small.arrayBuffer())).metadata()
			expect(smallMeta).toMatchObject({ width: 64, height: 64 })

			const badSize = await load(`${avatarUrl}?s=100`)
			expect(badSize.status).toBe(400)
			const unknownEtag = await load(`/avatars/${userId}/0000000000000000.webp`)
			expect(unknownEtag.status).toBe(404)

			const request = new Request('http://localhost/api/account/avatar', { method: 'DELETE' })
			// oxlint-disable-next-line eslint/new-cap
			const removed = await DELETE(context(request))
			expect([removed.status, removed.headers.get('Cache-Control')]).toEqual([204, 'no-store'])
			const gone = await load(avatarUrl)
			expect(gone.status).toBe(404)
		})
	})

	describe('PUT /api/account/avatar (Gravatar import)', () => {
		// Gravatar is never reached from tests: every call gets a 404, the cheapest real answer.
		let upstream: Mock<typeof fetch>

		beforeAll(() => {
			upstream = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }))
		})

		afterAll(() => {
			upstream.mockRestore()
		})

		/*
		 * The spy sees every fetch in the process, including stray background work from other test
		 * files, so assertions count only the requests that went to Gravatar.
		 */
		function gravatarRequests(): URL[] {
			return upstream.mock.calls.flatMap(([requested]) =>
				requested instanceof URL && requested.hostname === 'gravatar.com' ? [requested] : [],
			)
		}

		it('refuses an invalid email before touching the network', async () => {
			const response = await importGravatar('not an email')

			expect(response.status).toBe(400)
			expect(await response.json()).toMatchObject({ error: { code: 'INVALID_EMAIL' } })
			expect(gravatarRequests()).toBeEmpty()
		})

		it('uses the stored address when no email is submitted and leaves one-time addresses unstored', async () => {
			// The shared database outlives a run, and the email column is unique.
			const savedEmail = `saved-${crypto.randomUUID()}@example.com`

			const storedRow = await userRowFactory
				.transient({ db })
				.create({ id: crypto.randomUUID(), email: savedEmail })

			const storedUser = toUser(storedRow)

			const request = new Request('http://localhost/api/account/avatar', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: '{}',
			})

			const ctx = apiContextStub(request, { locals: { user: storedUser } })

			// oxlint-disable-next-line eslint/new-cap
			const response = await PUT(ctx)

			expect(response.status).toBe(404)
			expect(gravatarRequests().at(-1)?.href).toContain(
				new CryptoHasher('sha256').update(savedEmail).digest('hex'),
			)
			expect(db.select().from(usersTable).where(eq(usersTable.id, userId)).get()?.email).toBeNull()
			db.delete(usersTable).where(eq(usersTable.id, storedRow.id)).run()
			upstream.mockClear()
		})

		it('allows 10 imports per hour, then 429 with Retry-After', async () => {
			for (let index = 0; index < 10; index += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				const response = await importGravatar('someone@example.com')
				expect(response.status).toBe(404)
				// oxlint-disable-next-line eslint/no-await-in-loop
				expect(await response.json()).toMatchObject({ error: { code: 'NO_GRAVATAR' } })
			}

			const limited = await importGravatar('someone@example.com')

			expect(limited.status).toBe(429)
			expect(limited.headers.get('Retry-After')).toBe('360')
			expect(gravatarRequests()).toHaveLength(10)
			expect(db.select().from(usersTable).where(eq(usersTable.id, userId)).get()?.email).toBeNull()
			// The hash of the email went upstream, never the email itself.
			const href = gravatarRequests()[0]?.href ?? ''
			expect(href).not.toContain('someone')
			expect(href).toMatch(/^https:\/\/gravatar\.com\/avatar\/[0-9a-f]{64}\?/u)
		})
	})
})
