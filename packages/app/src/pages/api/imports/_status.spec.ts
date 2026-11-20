import { describe } from 'bun:test'

import { describeAuthz } from '#tests/helpers/authz'

import { GET } from './status'

describe('GET /api/imports/status', () => {
	describeAuthz([{ method: 'GET', path: `/api/imports/status`, handler: GET }])
})
