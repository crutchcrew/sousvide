import { describe, expect, it, spyOn } from 'bun:test'

import * as account from '#/features/account/server'
import * as refresh from '#/features/channel/jobs/refresh-channels'
import { assertContract } from '#/server/invidious/contracts/assert'
import { subscriptionsContract } from '#/server/invidious/contracts/subscriptions'
import * as users from '#/server/user'
import { userFactory } from '#tests/factories/user'

import { DELETE, POST } from './[ucid]'
import { GET } from './index'

const listSubscriptions = GET

const subscribeTo = POST

const unsubscribeFrom = DELETE

const user = userFactory.build()

const ucid = 'UC0000000000000000000001'

function context(method: string, id = ucid) {
	const url = new URL(`https://local.test/api/v1/auth/subscriptions/${id}`)

	return {
		url,
		request: new Request(url, { method }),
		params: { ucid: id },
		locals: { user, apiToken: null },
	}
}

describe('subscriptions', () => {
	it('subscription listing matches the upstream contract', async () => {
		const list = spyOn(users, 'getSubscriptionList').mockResolvedValue([
			{
				channelId: ucid,
				displayName: 'Example',
				handle: null,
				avatarUrl: null,
				subscribedAt: new Date(0),
			},
		])

		try {
			const response = await listSubscriptions(context('GET'), true)
			const body = await response.json()
			assertContract(subscriptionsContract, body)
			expect(body).toEqual([{ author: 'Example', authorId: ucid }])
		} finally {
			list.mockRestore()
		}
	})

	it('subscription mutations validate channel ids, call domain operations and return 204', async () => {
		const subscribe = spyOn(account, 'subscribeToChannel').mockResolvedValue({
			channelId: ucid,
			handle: null,
			displayName: 'Example',
			avatarUrl: null,
			subscribedAt: new Date(),
		})

		const unsubscribe = spyOn(account, 'unsubscribeFromChannel').mockResolvedValue()
		const refreshNow = spyOn(refresh, 'refreshChannelNow').mockResolvedValue()

		try {
			const invalid = await subscribeTo(context('POST', 'bad'), true)
			const subscribed = await subscribeTo(context('POST'), true)
			const unsubscribed = await unsubscribeFrom(context('DELETE'), true)
			expect([invalid.status, subscribed.status, unsubscribed.status]).toEqual([400, 204, 204])
			expect(subscribe).toHaveBeenCalledWith(user, ucid)
			expect(unsubscribe).toHaveBeenCalledWith(user, ucid)
			expect(refreshNow).toHaveBeenCalledWith(ucid)
		} finally {
			subscribe.mockRestore()
			unsubscribe.mockRestore()
			refreshNow.mockRestore()
		}
	})
})
