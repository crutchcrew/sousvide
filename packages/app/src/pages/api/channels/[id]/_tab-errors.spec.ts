import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Utils } from 'youtubei.js'

import * as tabs from '#/features/channel/server/tabs'
import { apiContextStub } from '#tests/setup/astro'

import { GET as channelTab } from './[tab]'

const id = 'UCxxxxxxxxxxxxxxxxxxxxxx'

describe('GET /api/channels/:id/:tab errors', () => {
	afterEach(() => {
		mock.restore()
	})

	it('answers 404 for a channel YouTube does not know, as the channel document does', async () => {
		spyOn(tabs, 'getChannelTab').mockRejectedValue(
			new Utils.ChannelError('This channel does not exist.'),
		)

		const request = new Request(`https://video.example/api/channels/${id}/videos`)

		const response = await channelTab(
			apiContextStub(request, { params: { id, tab: 'videos' }, locals: { user: null } }),
		)

		expect(response.status).toBe(404)
		expect(await response.json()).toEqual({
			error: { code: 'NOT_FOUND', message: 'This channel does not exist.' },
		})
	})
})
