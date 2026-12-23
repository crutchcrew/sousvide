import { afterAll, beforeAll, describe, expect, it, spyOn, type Mock } from 'bun:test'

import { db } from '#/server/db'
import { subscriptionsTable } from '#/server/db/schema/library'
import { channelsTable } from '#/server/db/schema/youtube'

import { confirm, events, newUser } from '../imports/_fixtures'
import * as warm from '../imports/_warm'
import { seed, stored } from './_fixtures'
import { download } from './_library'

const SEEDED = `UC${'e'.repeat(22)}`

const NAMED = `UC${'n'.repeat(22)}`

const NAME = String.raw`A "quoted" \opml 🍲`

describe('GET /api/exports/newpipe-subscriptions', () => {
	let warming: Mock<typeof warm.warmAfterImport>

	beforeAll(() => {
		/* Warming fetches from YouTube; none of these tests is about that. */
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
	})

	afterAll(() => {
		warming.mockRestore()
	})

	it('is the JSON NewPipe’s strict parser takes, and imports as the same channels', async () => {
		const [owner, other] = await Promise.all([newUser(), newUser()])
		seed(owner.id)
		db.insert(channelsTable).values({ id: NAMED, title: NAME }).onConflictDoNothing().run()
		db.insert(subscriptionsTable).values({ userId: owner.id, channelId: NAMED }).run()

		const response = await download(owner, 'newpipe-subscriptions')
		const body = await response.text()

		// Every key NewPipe knows, and no other: it rejects the file over one.
		expect(JSON.parse(body)).toEqual({
			app_version: '',
			app_version_int: 0,
			subscriptions: [
				{
					service_id: 0,
					url: `https://www.youtube.com/channel/${SEEDED}`,
					name: 'Export kitchen',
				},
				{ service_id: 0, url: `https://www.youtube.com/channel/${NAMED}`, name: NAME },
			],
		})

		await events(await confirm({ body, user: other, types: 'subscriptions' }))

		const imported = stored(other.id).subscriptions.map(({ id }) => id)

		expect(new Set(imported)).toEqual(new Set([SEEDED, NAMED]))
	})

	it('is an empty list for an empty library', async () => {
		const response = await download(await newUser(), 'newpipe-subscriptions')

		expect(await response.json()).toEqual({
			app_version: '',
			app_version_int: 0,
			subscriptions: [],
		})
	})
})
