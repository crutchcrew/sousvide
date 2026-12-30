import { describe } from 'bun:test'

import { listHiddenVideos } from '#/server/hidden'
import { describeMarkRoutes } from '#tests/helpers/mark-routes'

import { DELETE, PUT } from './[id]'

describe('PUT, DELETE /api/hidden/videos/:id', () => {
	describeMarkRoutes({
		path: '/api/hidden/videos',
		handlers: { PUT, DELETE },
		id: 'dQw4w9WgXcQ',
		errorCode: 'INVALID_VIDEO_ID',
		marked: listHiddenVideos,
	})
})
