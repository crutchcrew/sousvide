import { describe } from 'bun:test'

import { listHiddenChannels } from '#/server/hidden'
import { describeMarkRoutes } from '#tests/helpers/mark-routes'

import { DELETE, PUT } from './[id]'

describe('PUT, DELETE /api/hidden/channels/:id', () => {
	describeMarkRoutes({
		path: '/api/hidden/channels',
		handlers: { PUT, DELETE },
		id: 'UCuAXFkgsw1L7xaCfnd5JJOw',
		errorCode: 'INVALID_CHANNEL_ID',
		marked: listHiddenChannels,
	})
})
