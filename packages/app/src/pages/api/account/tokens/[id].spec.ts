import { describe, expect, it, mock } from 'bun:test'

import { userFactory } from '#tests/factories/user'

import { createTokenDeletion } from './[id]'

describe('[id]', () => {
	it('only owned tokens may be revoked, and revoke-all uses the authenticated owner', async () => {
		const user = userFactory.build()
		const revoke = mock((owner: string, id: string) => owner === user.id && id === 'owned')
		const revokeAll = mock<(userId: string) => void>()
		const handler = createTokenDeletion({ revoke, revokeAll })

		function call(id: string): Response | Promise<Response> {
			return handler({
				request: new Request(`https://local.test/api/account/tokens/${id}`, {
					method: 'DELETE',
				}),
				params: { id },
				locals: { user },
			})
		}

		const foreign = await call('foreign')
		const owned = await call('owned')
		const all = await call('all')

		expect([foreign.status, owned.status, all.status]).toEqual([404, 204, 204])
		expect(revokeAll).toHaveBeenCalledWith(user.id)
	})
})
