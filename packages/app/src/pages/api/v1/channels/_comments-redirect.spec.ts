import { describe, expect, it } from 'bun:test'

import { assertContract } from '#/server/invidious/contracts/assert'
import { channelCommentsRedirectContract } from '#/server/invidious/contracts/channel-comments-redirect'

import { GET as commentsGet } from './[ucid]/comments'
import { GET as legacyCommentsGet } from './comments/[ucid]'

const id = 'UCroutesxxxxxxxxxxxxxxxx'

function context(query = '') {
	const url = new URL(`https://local.test/api/v1/channels/${id}/comments${query}`)

	return { request: new Request(url), url, params: { ucid: id }, locals: { user: null } }
}

describe('the channel comments redirects', () => {
	it.each([
		{ path: 'channels/:ucid/comments', endpoint: commentsGet },
		{ path: 'channels/comments/:ucid', endpoint: legacyCommentsGet },
	])('answers $path with a 301 to the community tab, query kept', async ({ endpoint }) => {
		const plain = await endpoint(context(), true, false)
		const queried = await endpoint(context('?continuation=next&sort_by=new'), true, false)

		const redirect = {
			status: plain.status,
			location: plain.headers.get('Location'),
			body: await plain.text(),
		}

		assertContract(channelCommentsRedirectContract, redirect)
		expect([redirect.location, queried.headers.get('Location')]).toEqual([
			`/api/v1/channels/${id}/community`,
			`/api/v1/channels/${id}/community?continuation=next&sort_by=new`,
		])
	})
})
