import { describe, expect, it } from 'bun:test'

import { db } from '#/server/db'
import { listHiddenVideos, setVideoHidden } from '#/server/hidden'
import { userRowFactory } from '#tests/factories/user'
import { describeAuthz } from '#tests/helpers/authz'
import { apiContextStub } from '#tests/setup/astro'

import { DELETE } from './index'

const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)

const aliceUser = await userRowFactory.transient({ db }).create({ id, username: `alice-${id}` })

describe('DELETE /api/hidden/videos', () => {
	describeAuthz([{ method: 'DELETE', path: '/api/hidden/videos', handler: DELETE }])

	it('unhides every video on a request without Origin', async () => {
		setVideoHidden(aliceUser.id, 'dQw4w9WgXcQ', true)
		setVideoHidden(aliceUser.id, 'wjZofJX0v4M', true)

		const request = new Request('http://localhost/api/hidden/videos', { method: 'DELETE' })

		// oxlint-disable-next-line eslint/new-cap -- The route's HTTP method export is uppercase.
		const response = await DELETE(apiContextStub(request, { locals: { user: aliceUser } }))

		expect({ status: response.status, left: listHiddenVideos(aliceUser.id) }).toEqual({
			status: 204,
			left: [],
		})
	})
})
