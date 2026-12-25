import type { ApiResponse } from 'youtubei.js'

import { playlistVideoRawFactory } from './playlist-video'

/*
 * InnerTube's raw answers for a made-up playlist of 250 videos, 100 at a time, the 150th of them
 * unplayable. For specs that need YouTube's continuation tokens, which a parsed playlist hides.
 */

const TOTAL = 250

const CHUNK = 100

/** The items from `start`, and the item that carries the token of the next ones. */
function itemsFrom(start: number) {
	const end = Math.min(start + CHUNK, TOTAL)

	const videos = Array.from({ length: end - start }, (_, offset) => {
		const position = start + offset + 1

		return playlistVideoRawFactory
			.transient({
				videoId: `tube${`${position}`.padStart(6, '0')}A`,
				title: `Tube ${position}`,
				position,
				// A page is allowed to hold fewer than 100 rows.
				isPlayable: position !== 150,
			})
			.build()
	})

	const next = {
		continuationItemRenderer: {
			trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN',
			continuationEndpoint: {
				commandMetadata: { webCommandMetadata: { apiUrl: '/youtubei/v1/browse' } },
				continuationCommand: { token: `${end}`, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' },
			},
		},
	}

	return end < TOTAL ? [...videos, next] : videos
}

/** What `browse` answers for the playlist: its header and first 100 items. */
export function playlistResponse(): ApiResponse['data'] {
	return {
		metadata: { playlistMetadataRenderer: { title: 'Long tube' } },
		sidebar: {
			playlistSidebarRenderer: {
				items: [
					{
						playlistSidebarPrimaryInfoRenderer: {
							title: { simpleText: 'Long tube' },
							stats: [{ simpleText: `${TOTAL} videos` }],
						},
					},
				],
			},
		},
		contents: {
			twoColumnBrowseResultsRenderer: {
				tabs: [
					{
						tabRenderer: {
							selected: true,
							content: {
								sectionListRenderer: {
									contents: [
										{
											itemSectionRenderer: {
												contents: [{ playlistVideoListRenderer: { contents: itemsFrom(0) } }],
											},
										},
									],
								},
							},
						},
					},
				],
			},
		},
	}
}

/** What `browse` answers for the token of a later page. */
export function continuationResponse(token: string): ApiResponse['data'] {
	return {
		onResponseReceivedActions: [
			{ appendContinuationItemsAction: { continuationItems: itemsFrom(Number(token)) } },
		],
	}
}

/** What `browse` answers for a playlist that is private, deleted or was never there. */
export function deniedPlaylistResponse(): ApiResponse['data'] {
	return {
		contents: { twoColumnBrowseResultsRenderer: { tabs: [] } },
		alerts: [
			{
				alertRenderer: { type: 'ERROR', text: { simpleText: 'The playlist does not exist.' } },
			},
		],
	}
}
