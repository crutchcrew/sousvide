import { describe, expect, it } from 'bun:test'

import { db } from '#/server/db'
import { feedFeedbackTable } from '#/server/db/schema/feed'
import { listBlockedChannels } from '#/server/hidden'
import { aislistChannelRowFactory } from '#tests/factories/aislist'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { DELETE } from './exclusions'

const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const aliceUser = await userRowFactory.transient({ db }).create({ id, username: `alice-${id}` })

describe('DELETE /api/aislist/exclusions', () => {
	describeAuthz([{ method: 'DELETE', path: '/api/aislist/exclusions', handler: DELETE }])

	it('removes the marks on listed channels and keeps the others', async () => {
		const listed = `UC${id.padEnd(22, '1')}`
		const other = `UC${id.padEnd(22, '2')}`

		await aislistChannelRowFactory.transient({ db }).create({ channelId: listed })
		db.insert(feedFeedbackTable)
			.values([
				{ userId: id, kind: 'channel', targetId: listed },
				{ userId: id, kind: 'channel', targetId: other },
			])
			.run()

		// oxlint-disable-next-line eslint/new-cap -- Astro names route handlers after the HTTP method.
		const response = await DELETE(
			apiContextStub(
				new Request('https://video.example/api/aislist/exclusions', { method: 'DELETE' }),
				{ locals: { user: aliceUser } },
			),
		)

		expect(response.status).toBe(204)
		expect(listBlockedChannels(id).map((channel) => channel.id)).toEqual([other])
	})
})
