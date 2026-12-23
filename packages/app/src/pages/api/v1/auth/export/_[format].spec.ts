import { describe, expect, it } from 'bun:test'

import { record } from '#/features/import/server/formats/common'
import { EXPORT_FORMATS } from '#/lib/exports'
import { apiTokens } from '#/server/auth/invidious/api-tokens'
import { resolveCredentials } from '#/server/auth/invidious/credentials'
import { hashApiToken } from '#/server/auth/invidious/token-hash'
import { db } from '#/server/db'
import { apiTokenRowFactory } from '#tests/factories/api-token'
import { playlistFactory } from '#tests/factories/playlist'
import { apiContextStub } from '#tests/setup/astro'

import { seed } from '../../../exports/_fixtures'
import { newUser } from '../../../imports/_fixtures'
import { GET as subscriptions } from '../subscriptions/index'
import { GET as handler, OPTIONS as preflight } from './[format]'

function issue(userId: string, ...scopes: string[]): { id: string; token: string } {
	return apiTokens.issue(userId, scopes, { label: 'Export spec' })
}

/* Resolves the token as the middleware does, so a revoked one is refused by the real lookup. */
async function download(
	token: string | null,
	path = 'sousvide',
	{ enabled = true, base = 'export' }: { enabled?: boolean; base?: string } = {},
) {
	const request = new Request(`https://local.test/api/v1/auth/${base}/${path}`, {
		headers: token === null ? {} : { Authorization: `Bearer ${token}` },
	})

	const { user, apiToken } = await resolveCredentials(request, '192.0.2.136')
	const [format] = path.split('?')
	const ctx = apiContextStub(request, { params: { format }, locals: { user, apiToken } })
	const response = await handler(ctx, enabled)

	return response
}

async function library(token: string, path?: string): Promise<ReturnType<typeof record>> {
	const response = await download(token, path)

	return record(JSON.parse(await response.text()))
}

async function refusal(response: Response) {
	return {
		status: response.status,
		body: await response.json(),
		cache: response.headers.get('Cache-Control'),
		origin: response.headers.get('Access-Control-Allow-Origin'),
		file: response.headers.has('Content-Disposition'),
	}
}

function refused(status: number, error: string) {
	return { status, body: { error }, cache: 'no-store', origin: '*', file: false }
}

describe('GET /api/v1/auth/export/[format]', () => {
	it.each(Object.keys(EXPORT_FORMATS))(
		'%s downloads with its own scope, as a file no cache keeps',
		async (format) => {
			const user = await newUser()
			const response = await download(issue(user.id, `GET:export/${format}`).token, format)
			await response.body?.cancel()

			expect(response.status).toBe(200)
			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
			expect(response.headers.get('Content-Disposition')).toMatch(
				/^attachment; filename="[\w.-]+"$/u,
			)
		},
	)

	it.each(['GET:export/*', ':export/*', 'GET:export/sous*', ':export/sousvide'])(
		'the scope %s covers it',
		async (scope) => {
			const user = await newUser()
			const response = await download(issue(user.id, scope).token)
			await response.body?.cancel()

			expect(response.status).toBe(200)
		},
	)

	it.each([
		':*',
		'GET:*',
		'GET:e*',
		'GET:export*',
		'GET:export',
		'GET:export/invidious',
		'GET:export/sousvid',
		'POST:export/sousvide',
		'POST:*',
		'GET:playlists*',
	])('the scope %s does not', async (scope) => {
		const user = await newUser()
		const response = await download(issue(user.id, scope).token)

		expect(await refusal(response)).toEqual(refused(403, 'Invalid scope'))
	})

	it('covers full access and exports when an app asks for both', async () => {
		const user = await newUser()
		const response = await download(issue(user.id, ':*', 'GET:export/*').token)
		await response.body?.cancel()

		expect(response.status).toBe(200)
	})

	it.each([':*', 'GET:*'])(
		'refuses a %s token approved before exports existed, which other routes still take',
		async (scope) => {
			const user = await newUser()
			const token = `svt_${crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: 'base64url', omitPadding: true })}`
			seed(user.id)
			await apiTokenRowFactory.transient({ db }).create({
				id: crypto.randomUUID(),
				userId: user.id,
				hash: hashApiToken(token),
				scopes: [scope],
				createdAt: new Date('2026-11-01'),
			})

			const refusedExport = await download(token)
			/* The same route under a path that doesn't read `export/` until it is decoded. */
			const encoded = await download(token, 'sousvide', { base: '%65xport' })

			const request = new Request('https://local.test/api/v1/auth/subscriptions', {
				headers: { Authorization: `Bearer ${token}` },
			})

			const { user: owner, apiToken } = await resolveCredentials(request, '192.0.2.136')

			const other = await subscriptions(
				apiContextStub(request, { locals: { user: owner, apiToken } }),
				true,
			)

			expect(await refusal(refusedExport)).toEqual(refused(403, 'Invalid scope'))
			expect(await refusal(encoded)).toEqual(refused(403, 'Invalid scope'))
			expect(other.status).toBe(200)
			expect(await other.json()).toHaveLength(1)
		},
	)

	it('holds the library of the token’s user and nobody else’s', async () => {
		const [owner, other] = await Promise.all([newUser(), newUser()])
		seed(owner.id)
		await playlistFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), userId: other.id, title: 'Only mine' })

		const theirs = await library(issue(owner.id, 'GET:export/sousvide').token)
		const mine = await library(issue(other.id, 'GET:export/*').token)

		expect(theirs.subscriptions).toHaveLength(1)
		expect(theirs.history).toHaveLength(4)
		expect(JSON.stringify(theirs)).not.toContain('Only mine')
		expect(mine).toMatchObject({
			subscriptions: [],
			playlists: [{ title: 'Only mine' }],
			watchLater: [],
			liked: [],
			dislikes: [],
			history: [],
			hiddenChannels: [],
			hiddenVideos: [],
		})
	})

	it('takes `types`, and answers 400 for one it doesn’t know', async () => {
		const user = await newUser()
		const { token } = issue(user.id, 'GET:export/sousvide')
		const document = await library(token, 'sousvide?types=liked')
		const unknown = await download(token, 'sousvide?types=liked,nothing')

		expect(Object.keys(document)).toEqual(['format', 'version', 'exportedAt', 'liked'])
		expect(await refusal(unknown)).toEqual(
			refused(400, 'Select at least one kind of data to export, and only known ones'),
		)
	})

	it('answers 404 for a format it doesn’t know', async () => {
		const user = await newUser()
		const response = await download(issue(user.id, 'GET:export/*').token, 'constructor')

		expect(await refusal(response)).toEqual(refused(404, 'Unknown export format'))
	})

	it('refuses a token from the moment it is revoked', async () => {
		const user = await newUser()
		const { id, token } = issue(user.id, 'GET:export/*')
		const before = await download(token)
		await before.body?.cancel()

		apiTokens.revoke(user.id, id)

		const after = await download(token)

		expect(before.status).toBe(200)
		expect(await refusal(after)).toEqual(refused(403, 'Request must be authenticated'))
	})

	it('refuses a request without a token', async () => {
		const response = await download(null)

		expect(await refusal(response)).toEqual(refused(403, 'Request must be authenticated'))
	})

	it('is not there while the Invidious API is off', async () => {
		const user = await newUser()

		const response = await download(issue(user.id, 'GET:export/*').token, 'sousvide', {
			enabled: false,
		})

		expect(await refusal(response)).toEqual(refused(404, 'Not found'))
	})

	it('answers the preflight of a web client', () => {
		const request = new Request('https://local.test/api/v1/auth/export/sousvide', {
			method: 'OPTIONS',
		})

		const response = preflight(apiContextStub(request), true)

		expect(response.status).toBe(204)
		expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Authorization')
	})
})
