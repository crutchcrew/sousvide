import { describe, expect, it } from 'bun:test'

import type { APIContext } from 'astro'
import { and, eq, isNull } from 'drizzle-orm'
import { strToU8, zipSync } from 'fflate'

import { db } from '#/server/db'
import { playlistsTable, systemPlaylists } from '#/server/db/schema/library'
import { userRowFactory } from '#tests/factories/user'
import { apiContextStub } from '#tests/setup/astro'

import { POST } from './[kind]'

const ARCHIVE = zipSync({
	'Takeout/YouTube and YouTube Music/playlists/Cooking-videos.csv': strToU8(
		'Video ID,Playlist video creation timestamp\nabcdefghijk,2026-10-01T10:00:00+00:00\n',
	),
	'Takeout/YouTube and YouTube Music/history/watch-history.json': strToU8('[]'),
})

async function post(user: APIContext['locals']['user'], signal?: AbortSignal): Promise<Response> {
	const context = apiContextStub(
		new Request('http://localhost/api/imports/takeout', {
			method: 'POST',
			body: ARCHIVE,
			signal,
		}),
		{ params: { kind: 'takeout' }, locals: { user } },
	)

	// oxlint-disable-next-line eslint/new-cap -- Astro names HTTP method handlers in uppercase
	const response = await POST(context)

	return response
}

async function newUser() {
	const user = await userRowFactory
		.transient({ db })
		.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

	db.insert(playlistsTable).values(systemPlaylists(user.id)).run()

	return user
}

/** The playlists the user has besides the built-in ones. */
function ownPlaylists(userId: string): number {
	return db
		.select()
		.from(playlistsTable)
		.where(and(eq(playlistsTable.userId, userId), isNull(playlistsTable.kind)))
		.all().length
}

describe('POST /api/imports/takeout', () => {
	it('reads a whole Takeout zip and saves its sections', async () => {
		const user = await newUser()
		const response = await post(user)

		expect(response.status).toBe(200)
		expect(await response.text()).toContain('"format":"Google Takeout"')
		expect(ownPlaylists(user.id)).toBe(1)
	})

	it('saves nothing for a request that was cancelled before the save', async () => {
		const user = await newUser()
		const response = await post(user, AbortSignal.abort())

		expect(response.status).toBe(499)
		expect(ownPlaylists(user.id)).toBe(0)
	})

	it('rejects a non-zip body as a format error', async () => {
		const user = await newUser()

		const context = apiContextStub(
			new Request('http://localhost/api/imports/takeout', {
				method: 'POST',
				body: 'not a zip, but long enough to look for an end record in',
			}),
			{ params: { kind: 'takeout' }, locals: { user } },
		)

		// oxlint-disable-next-line eslint/new-cap -- Astro names HTTP method handlers in uppercase
		const response = await POST(context)

		expect(response.status).toBe(400)
	})
})
