/*
 * Src/invidious/routes/api/v1/channels.cr tab actions at UPSTREAM.sha (57cc097). `shows` is not
 * routed there; FreeTube's `getInvidiousChannelShows` reads it in the playlists shape.
 */
import { type } from 'arktype'

import { searchPlaylistContract, searchVideoContract } from './search'

/* The videos, shorts, streams and latest actions. */
export const channelVideosTabContract = type({
	'+': 'reject',
	videos: searchVideoContract.array(),
	'continuation?': 'string',
})

/* The playlists, releases, podcasts, courses and shows actions. */
export const channelPlaylistsTabContract = type({
	'+': 'reject',
	playlists: searchPlaylistContract.array(),
	'continuation?': 'string',
})

export const channelTabContract = channelVideosTabContract.or(channelPlaylistsTabContract)
