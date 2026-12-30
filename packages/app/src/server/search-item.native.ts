import type { LibraryDb } from './db/types'
import { withDeArrowTitles } from './dearrow-titles'
import { auxUrl } from './invidious/media-urls'
import type { SearchItem } from './invidious/search-types'
import { playlistThumbnail } from './invidious/urls'
import type { VideoUrlOptions } from './invidious/video-formats'
import { withWatchProgress } from './library'
import { userPictureUrl, ytimgThumbnailUrl } from './proxy-url'
import type { User } from './user'
import { nativeVideoCard, type NativeVideoCard } from './video-card.native'
import { signedAvatarUrl } from './video.native'

type ImageOptions = Pick<VideoUrlOptions, 'origin' | 'now'>

type Of<Kind extends SearchItem['kind']> = Extract<SearchItem, { kind: Kind }>['item']

/** A search or channel-tab result with only this instance's signed image URLs. */
export type NativeSearchItem =
	| { kind: 'video' | 'shorts'; item: NativeVideoCard<Of<'video' | 'shorts'>> }
	| { kind: 'channel'; item: Of<'channel'> }
	| { kind: 'playlist'; item: Of<'playlist'> }
	| { kind: 'hashtag'; item: Of<'hashtag'> }

/**
 * A playlist thumbnail as a signed `/vi/` or `/ggpht/` URL. The parsers hand over a raw
 * `i.ytimg.com` URL, a raw or proxied `yt3` URL or a proxied `/img/<id>/<file>` path depending on
 * the renderer; anything else becomes null rather than leaking an upstream or `/img/` URL.
 */
export function signedPlaylistImageUrl(
	source: string | null,
	options: ImageOptions,
): string | null {
	if (source === null || source === '') {
		return null
	}

	const video = ytimgThumbnailUrl(source) ?? (/^\/img\/[\w-]{11}\//u.test(source) ? source : null)

	if (video !== null) {
		return playlistThumbnail(options.origin, video, options.now)
	}

	const picture = source.startsWith('/img/usr/') ? source : userPictureUrl(source, 320)

	return picture === null
		? null
		: auxUrl(options.origin, picture.replace(/^\/img\/usr/u, '/ggpht'), options.now)
}

/**
 * One result for the native API. Sign after the cached loader: the loaders' shapes are shared and
 * keep the unsigned images.
 */
export function nativeSearchItem(entry: SearchItem, options: ImageOptions): NativeSearchItem {
	if (entry.kind === 'channel') {
		return {
			kind: 'channel',
			item: { ...entry.item, avatarUrl: signedAvatarUrl(entry.item.avatarUrl, options) },
		}
	}

	if (entry.kind === 'playlist') {
		return {
			kind: 'playlist',
			item: {
				...entry.item,
				thumbnailUrl: signedPlaylistImageUrl(entry.item.thumbnailUrl, options),
			},
		}
	}

	if (entry.kind === 'hashtag') {
		return entry
	}

	return { kind: entry.kind, item: nativeVideoCard(entry.item, options) }
}

/**
 * The results with the viewer's watch progress (null when anonymous) and DeArrow's titles on their
 * videos and shorts. Apply it after `nativeSearchItem`, so the cached loader output stays unpersonalized.
 */
export async function withViewerItems(
	user: User | null,
	items: NativeSearchItem[],
	db?: LibraryDb,
): Promise<NativeSearchItem[]> {
	const cards = items.flatMap((entry) =>
		entry.kind === 'video' || entry.kind === 'shorts' ? [entry.item] : [],
	)

	const viewed = await withDeArrowTitles(user, await withWatchProgress(user, cards, db))
	const byId = new Map(viewed.map((card) => [card.id, card]))

	return items.map((entry) =>
		entry.kind === 'video' || entry.kind === 'shorts'
			? { kind: entry.kind, item: byId.get(entry.item.id) ?? entry.item }
			: entry,
	)
}
