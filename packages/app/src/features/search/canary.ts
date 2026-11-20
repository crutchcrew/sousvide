import { type } from 'arktype'

import {
	assertSchema,
	channelId,
	nonEmpty,
	registerProbe,
	SAMPLES,
	searchVideoCards,
} from '#/server/canary'

import { searchPage } from './server/search'

const search = type({
	videos: searchVideoCards,
	channels: type({ id: channelId, displayName: nonEmpty }).array(),
})

registerProbe('search', async () => {
	assertSchema(search, await searchPage(SAMPLES.query))
})
