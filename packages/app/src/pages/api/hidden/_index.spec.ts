import { describe, expect, it } from 'bun:test'

import { type } from 'arktype'

import { db } from '#/server/db'
import { setChannelHidden, setVideoHidden } from '#/server/hidden'
import { channelFactory } from '#tests/factories/channel'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { GET } from './index'

const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const aliceUser = await userRowFactory.transient({ db }).create({ id, username: `alice-${id}` })

function get(url = 'http://localhost/api/hidden'): Promise<Response> | Response {
	// oxlint-disable-next-line eslint/new-cap -- The route's HTTP method export is uppercase.
	return GET(apiContextStub(new Request(url), { locals: { user: aliceUser } }))
}

describe('GET /api/hidden', () => {
	describeAuthz([{ method: 'GET', path: '/api/hidden', handler: GET }])

	it('lists what is hidden, newest first and never cached', async () => {
		setVideoHidden(aliceUser.id, 'dQw4w9WgXcQ', true)

		const response = await get()

		expect({
			cache: response.headers.get('Cache-Control'),
			body: await response.json(),
		}).toMatchObject({
			cache: 'no-store',
			body: { channels: [], videos: [{ id: 'dQw4w9WgXcQ' }] },
		})

		setVideoHidden(aliceUser.id, 'dQw4w9WgXcQ', false)
	})

	it('signs the avatar of a hidden channel, with no upstream or /img/ URL', async () => {
		const hiddenChannel = await channelFactory.transient({ db }).create({
			id: `UC${id.padEnd(22, '0')}`,
			avatarUrl: 'https://yt3.ggpht.com/hidden=s88-c-k-c0x00ffffff-no-rj',
		})

		setChannelHidden(aliceUser.id, hiddenChannel.id, true)

		const response = await get('https://video.example/api/hidden')
		const text = await response.text()

		const { channels } = type({
			channels: type({ id: 'string', avatarUrl: 'string' }).array(),
		}).assert(JSON.parse(text))

		expect(channels.map((channel) => channel.id)).toEqual([hiddenChannel.id])
		expect(channels[0]?.avatarUrl).toMatch(/^https:\/\/video\.example\/ggpht\/.*=s176\?/u)
		expect(text).not.toMatch(/ggpht\.com|ytimg\.com|googleusercontent\.com|\/img\//u)

		setChannelHidden(aliceUser.id, hiddenChannel.id, false)
	})
})
