import type { searchContract } from '#/server/invidious/contracts/search'
import { searchChannel, searchHashtag, searchPlaylist, searchVideo } from '#/server/invidious/items'
import type { SearchItem } from '#/server/invidious/search-types'

export function invidiousSearch(items: SearchItem[], origin: string): typeof searchContract.infer {
	return items.map((entry) => {
		if (entry.kind === 'channel') {
			return searchChannel(entry.item, origin)
		}

		if (entry.kind === 'playlist') {
			return searchPlaylist(entry.item, origin)
		}

		if (entry.kind === 'hashtag') {
			return searchHashtag(entry.item)
		}

		return searchVideo(entry.item, origin)
	})
}
