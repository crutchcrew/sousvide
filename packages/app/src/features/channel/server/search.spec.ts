import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as channel from '#/server/channel'

import { continueChannelSearch, searchChannel } from './search'

const id = 'UCsearchxxxxxxxxxxxxxxxx'

describe('continueChannelSearch', () => {
	afterEach(() => {
		mock.restore()
	})

	it('continues only the search that gave out the cursor, in any casing', async () => {
		const last = { videos: [], has_continuation: false }

		const search = mock().mockResolvedValue({
			videos: [],
			has_continuation: true,
			getContinuation: mock().mockResolvedValue(last),
		})

		// SAFETY: `searchChannel` only calls `search` on the page.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
		spyOn(channel, 'getChannelPage').mockResolvedValue({ search } as never)

		const { nextCursor } = await searchChannel(id, 'Music')
		const cursor = nextCursor ?? ''

		expect(await continueChannelSearch(id, 'music', cursor)).toEqual({
			videos: [],
			nextCursor: null,
		})
		expect(continueChannelSearch(id, 'other', cursor)).toBeNull()
		expect(continueChannelSearch('UCotherxxxxxxxxxxxxxxxxx', 'Music', cursor)).toBeNull()
		expect(continueChannelSearch(id, 'Music', 'unknown')).toBeNull()
	})
})
