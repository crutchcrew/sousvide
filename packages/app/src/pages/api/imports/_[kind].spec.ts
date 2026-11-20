import { describe, expect, it } from 'bun:test'

import type { APIContext } from 'astro'

import { importExport } from '#/features/import/server/file'
import type { ImportEvent } from '#/lib/imports'
import { db } from '#/server/db'
import { playlistsTable, systemPlaylists } from '#/server/db/schema/library'
import { BODY_LIMITS } from '#/server/limits'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { POST } from './[kind]'

async function callFile(
	body: BodyInit,
	user: APIContext['locals']['user'],
	headers?: HeadersInit,
): Promise<Response> {
	const context = apiContextStub(
		new Request('http://localhost/api/imports/file', { method: 'POST', body, headers }),
		{ params: { kind: 'file' }, locals: { user } },
	)

	// oxlint-disable-next-line eslint/new-cap -- Astro names HTTP method handlers in uppercase
	const response = await POST(context)

	return response
}

describe('POST /api/imports/[kind]', () => {
	describeAuthz([
		{ method: 'POST', path: '/api/imports/file', handler: POST, params: { kind: 'file' } },
		{
			method: 'POST',
			path: `/api/imports/history`,
			handler: POST,
			params: { kind: 'history' },
		},
	])

	it('file route detects content, streams section counts and merges repeated imports', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		db.insert(playlistsTable).values(systemPlaylists(user.id)).run()

		const body = JSON.stringify({
			subscriptions: ['bad'],
			playlists: [{ title: 'Import fixture', videos: ['abcdefghijk'] }],
			watch_history: ['lmnopqrstuv', 'bad'],
		})

		const first = await callFile(body, user, { 'Content-Type': 'application/octet-stream' })
		expect(first.status).toBe(200)
		expect(first.headers.get('Content-Type')).toBe('application/x-ndjson')

		// SAFETY: these lines are emitted by the endpoint under test as ImportEvent.
		const stream = await first.text()

		const events = stream
			.trim()
			.split('\n')
			.map((line) => {
				// SAFETY: the endpoint under test emits ImportEvent JSON.
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion
				const event = JSON.parse(line) as ImportEvent

				return event
			})

		expect(events).toMatchObject([
			{
				type: 'result',
				result: {
					format: 'Invidious',
					added: 2,
					skipped: 2,
					sections: {
						subscriptions: { added: 0, skipped: 1 },
						playlists: { added: 1, playlists: 1 },
						history: { added: 1, skipped: 1 },
					},
				},
			},
			{ type: 'ready' },
		])
		const second = await callFile(body, user)
		expect(await second.text()).toContain('"added":0,"existing":2')
	})

	it('file subscription merge remains idempotent', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		const bytes = new TextEncoder().encode(
			JSON.stringify({ subscriptions: [`UC${'a'.repeat(22)}`] }),
		)

		const first = await importExport(user.id, bytes)
		const second = await importExport(user.id, bytes)
		expect(first.sections?.subscriptions.added).toBe(1)
		expect(second.sections?.subscriptions.existing).toBe(1)
	})

	it('file route returns clear format errors, enforces streaming limits and releases the user gate', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		const unknown = await callFile('not an export', user)
		expect(unknown.status).toBe(400)
		expect(await unknown.text()).toContain('Supported formats')

		const tooLarge = await callFile('{}', user, {
			'Content-Length': String(BODY_LIMITS.history + 1),
		})

		expect(tooLarge.status).toBe(413)
		const valid = await callFile('<opml><body/></opml>', user)
		expect(valid.status).toBe(200)
		await valid.text()
	})

	it('file route bounds uploads without Content-Length and rejects concurrent uploads', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		const pending = Promise.withResolvers<undefined>()

		const body = new ReadableStream<Uint8Array>({
			async start(controller) {
				await pending.promise
				controller.enqueue(new TextEncoder().encode('<opml><body/></opml>'))
				controller.close()
			},
		})

		const first = callFile(body, user)
		const concurrent = await callFile('{}', user)
		expect(concurrent.status).toBe(409)
		pending.resolve()
		const response = await first
		expect(response.status).toBe(200)
		await response.text()
		let sent = 0
		const chunk = new Uint8Array(1024 * 1024)

		const large = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent <= BODY_LIMITS.history) {
					controller.enqueue(chunk)
					sent += chunk.length
				} else {
					controller.close()
				}
			},
		})

		const tooLarge = await callFile(large, user)
		expect(tooLarge.status).toBe(413)
	})

	it('file route reports hostile OPML as a format error and releases the gate', async () => {
		const user = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		const xml = `<opml><body>${'<outline>'.repeat(10_000)}${'</outline>'.repeat(10_000)}</body></opml>`
		const response = await callFile(xml, user)
		expect(response.status).toBe(400)
		expect(await response.json()).toEqual({
			error: { code: 'INVALID_TAKEOUT', message: 'Invalid OPML export' },
		})
		const next = await callFile('<opml><body/></opml>', user)
		expect(next.status).toBe(200)
		await next.text()
	})
})
