/* Src/invidious/routes/api/v1/channels.cr channels at UPSTREAM.sha (57cc097). */
import { type } from 'arktype'

import { searchChannelContract } from './search'

export const relatedChannelsContract = type({
	'+': 'reject',
	relatedChannels: searchChannelContract.array(),
	'continuation?': 'string',
})
