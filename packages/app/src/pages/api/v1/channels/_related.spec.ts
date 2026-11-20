import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as relatedChannels from '#/features/search/server/related-channels'
import { assertContract } from '#/server/invidious/contracts/assert'
import { relatedChannelsContract } from '#/server/invidious/contracts/related-channels'

import { GET as channelsGet } from './[ucid]/channels'

const id = 'UCroutesxxxxxxxxxxxxxxxx'

function context(query = '') {
	const url = new URL(`https://local.test/api/v1/channels/${id}/channels${query}`)

	return { request: new Request(url), url, params: { ucid: id }, locals: { user: null } }
}

describe('GET /api/v1/channels/:ucid/channels', () => {
	afterEach(() => {
		mock.restore()
	})

	it('serves the channels a channel features as relatedChannels', async () => {
		const featured = {
			id: 'UCfeatured00000000000001',
			handle: 'featured',
			displayName: 'Featured',
			avatarUrl: null,
			subscriberCountText: '1.2M subscribers',
			videoCountText: '321 videos',
			descriptionSnippet: '',
			verified: true,
		}

		const load = spyOn(relatedChannels, 'getRelatedChannels')
		load.mockResolvedValueOnce({ channels: [featured], continuation: 'more' })
		load.mockResolvedValueOnce({ channels: [], continuation: null })

		const first = await channelsGet(context(), true, true)
		const last = await channelsGet(context('?continuation=more'), true, true)
		const value: unknown = await first.json()
		const end: unknown = await last.json()

		assertContract(relatedChannelsContract, value)
		assertContract(relatedChannelsContract, end)
		expect({ value, end, calls: load.mock.calls }).toMatchObject({
			value: {
				relatedChannels: [
					{
						type: 'channel',
						author: 'Featured',
						authorId: 'UCfeatured00000000000001',
						authorVerified: true,
						subCount: 1_200_000,
						videoCount: 321,
						channelHandle: '@featured',
					},
				],
				continuation: 'more',
			},
			end: { relatedChannels: [] },
			calls: [
				[id, undefined],
				[id, 'more'],
			],
		})
	})
})
