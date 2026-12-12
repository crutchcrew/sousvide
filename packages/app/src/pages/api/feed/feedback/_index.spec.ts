import { describe, expect, it } from 'bun:test'

import { db } from '#/server/db'
import { feedFeedbackTable } from '#/server/db/schema/feed'
import { channelFactory } from '#tests/factories/channel'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './index'

const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const aliceUser = await userRowFactory.transient({ db }).create({ id, username: `alice-${id}` })

describe('GET /api/feed/feedback', () => {
	describeAuthz([{ method: 'GET', path: '/api/feed/feedback', handler: GET }])

	it('lists what was marked, newest first, with a signed avatar and never cached', async () => {
		const blockedChannel = await channelFactory.transient({ db }).create({
			id: `UC${id.padEnd(22, '1')}`,
			avatarUrl: 'https://yt3.ggpht.com/blocked=s88-c-k-c0x00ffffff-no-rj',
		})

		const olderVideo = await videoFactory
			.transient({ db })
			.create({ id: `${id.slice(0, 8)}-ol`, title: 'Older' })

		const newerVideo = await videoFactory
			.transient({ db })
			.create({ id: `${id.slice(0, 8)}-ne`, title: 'Newer' })

		db.insert(feedFeedbackTable)
			.values([
				{ userId: aliceUser.id, kind: 'video', targetId: olderVideo.id, createdAt: new Date(1000) },
				{ userId: aliceUser.id, kind: 'video', targetId: newerVideo.id, createdAt: new Date(2000) },
				{
					userId: aliceUser.id,
					kind: 'channel',
					targetId: blockedChannel.id,
					createdAt: new Date(1000),
				},
			])
			.run()

		// oxlint-disable-next-line eslint/new-cap
		const response = await GET(
			apiContextStub(new Request('https://video.example/api/feed/feedback'), {
				locals: { user: aliceUser },
			}),
		)

		const text = await response.text()
		const body: unknown = JSON.parse(text)

		expect(response.headers.get('Cache-Control')).toBe('no-store')
		expect(body).toMatchObject({
			channels: [{ id: blockedChannel.id }],
			videos: [
				{ id: newerVideo.id, title: 'Newer' },
				{ id: olderVideo.id, title: 'Older' },
			],
		})
		expect(text).toMatch(/"avatarUrl":"https:\/\/video\.example\/ggpht\/[^"]*=s176\?/u)
		expect(text).not.toMatch(/ggpht\.com|ytimg\.com|googleusercontent\.com|\/img\//u)
	})
})
