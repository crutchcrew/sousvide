import { describe, expect, it } from 'bun:test'

import { Parser, YTNodes } from 'youtubei.js'

import { youtubeLockupFactory } from '#tests/factories/youtube'

import { orderedPlaylist } from './ordered-playlist'

describe('orderedPlaylist', () => {
	it('falls back from a custom playlist cover to the tap command video', () => {
		const node = Parser.parseItem(
			youtubeLockupFactory
				.transient({
					contentType: 'PLAYLIST',
					collectionThumbnail: true,
					thumbnailUrls: ['https://i9.ytimg.com/s_p/PLexample/landscape_maxresdefault.jpg'],
					firstVideoId: 'kMtN9KJHn5Y',
				})
				.build(),
			YTNodes.LockupView,
		)

		if (node === null) {
			throw new Error('Playlist lockup must parse')
		}

		expect(orderedPlaylist(node)).toMatchObject({
			thumbnailUrl: 'https://i.ytimg.com/vi/kMtN9KJHn5Y/hqdefault.jpg',
		})
	})
})
