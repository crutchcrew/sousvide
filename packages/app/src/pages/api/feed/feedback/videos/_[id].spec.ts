import { describe } from 'bun:test'

import { listNotInterestedVideos } from '#/server/hidden'
import { describeMarkRoutes } from '#tests/helpers/mark-routes'

import { DELETE, PUT } from './[id]'

describe('PUT, DELETE /api/feed/feedback/videos/:id', () => {
	describeMarkRoutes({
		path: '/api/feed/feedback/videos',
		handlers: { PUT, DELETE },
		id: 'dQw4w9WgXcQ',
		errorCode: 'INVALID_VIDEO_ID',
		marked: listNotInterestedVideos,
	})
})
