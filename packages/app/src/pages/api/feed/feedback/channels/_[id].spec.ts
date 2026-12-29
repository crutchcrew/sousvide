import { describe } from 'bun:test'

import { listBlockedChannels } from '#/server/hidden'
import { describeMarkRoutes } from '#tests/helpers/mark-routes'

import { DELETE, PUT } from './[id]'

describe('PUT, DELETE /api/feed/feedback/channels/:id', () => {
	describeMarkRoutes({
		path: '/api/feed/feedback/channels',
		handlers: { PUT, DELETE },
		id: 'UCuAXFkgsw1L7xaCfnd5JJOw',
		errorCode: 'INVALID_CHANNEL_ID',
		marked: listBlockedChannels,
	})
})
