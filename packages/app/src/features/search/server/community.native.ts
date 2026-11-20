import { type } from 'arktype'

import { cursorKind, decodeCursor, encodeCursor, type CursorKind } from '#/server/cursor'
import { decodeDate } from '#/server/invidious/decode-date'
import { auxUrl } from '#/server/invidious/media-urls'
import type { SearchPlaylistData, SearchVideoData } from '#/server/invidious/search-types'
import { authorThumbnails, playlistThumbnail, videoThumbnails } from '#/server/invidious/urls'
import { parseViewCount } from '#/server/youtube'

import { getCommunityPage, type AttachmentData, type ImageData, type PostData } from './community'
import { imageSizes } from './community.invidious'

/* The widest image a phone feed needs; the proxy serves the fixed widths in `imageSizes`. */
const IMAGE_WIDTH = 640

const AVATAR_WIDTH = 176

export interface NativeImage {
	url: string
	width: number
	height: number
}

/* Only this instance's signed URLs: the channel avatar and thumbnail are rewritten, never passed through. */
export interface NativeVideoAttachment extends Omit<SearchVideoData, 'channel'> {
	thumbnailUrl: string
	channel: SearchVideoData['channel']
}

export interface NativePlaylistAttachment extends Omit<SearchPlaylistData, 'thumbnailUrl'> {
	thumbnailUrl: string | null
}

export type NativeAttachment =
	| { kind: 'image'; image: NativeImage | null }
	| { kind: 'multiImage'; images: (NativeImage | null)[] }
	| {
			kind: 'poll' | 'quiz'
			totalVotes: string
			choices: { text: string; image: NativeImage | null; isCorrect: boolean }[]
	  }
	| { kind: 'video'; item: NativeVideoAttachment }
	| { kind: 'playlist'; item: NativePlaylistAttachment }
	| { kind: 'unknown' }

export interface NativePost {
	id: string
	author: string
	authorId: string
	authorImage: string | null
	content: string
	/** YouTube's relative text such as "3 days ago". */
	publishedText: string
	/** ISO time decoded from `publishedText`: approximate, null when the text is not decodable. */
	published: string | null
	likeCount: number
	/** The reply-button count, the same number as `commentCount`. */
	replyCount: number
	/** The number of comments on the post, for clients that name it so. */
	commentCount: number
	attachment: NativeAttachment | null
}

export interface CommunityTabPage {
	items: NativePost[]
	/** Pass as `?cursor=` for the next page; null on the last one. */
	nextCursor: string | null
}

const tokenSchema = type({ token: 'string > 0' })

/* The posts of one channel are one list: the kind names the channel, so another channel's cursor is `INVALID_CURSOR`. */
function postsCursor(id: string): CursorKind<typeof tokenSchema> {
	return cursorKind(`channel-posts:${id}`, tokenSchema)
}

function avatarUrl(source: string | null, origin: string): string | null {
	return authorThumbnails(origin, source).find((item) => item.width === AVATAR_WIDTH)?.url ?? null
}

/* `imageSizes` builds unsigned `/ggpht/` URLs, which the route serves only to a cookie user or a public instance. */
function image(source: ImageData | null, origin: string): NativeImage | null {
	const sized = imageSizes(source, origin).find((item) => item.width === IMAGE_WIDTH)

	if (sized === undefined) {
		return null
	}

	const { pathname, search } = new URL(sized.url)

	return { ...sized, url: auxUrl(origin, pathname + search) }
}

function videoAttachment(item: SearchVideoData, origin: string): NativeVideoAttachment {
	const thumbnail = videoThumbnails(origin, item.id).find((entry) => entry.quality === 'medium')

	return {
		...item,
		thumbnailUrl: thumbnail?.url ?? '',
		channel: {
			...item.channel,
			avatarUrl: avatarUrl(item.channel.avatarUrl, origin),
		},
	}
}

function attachment(source: AttachmentData, origin: string): NativeAttachment {
	if (source.kind === 'image') {
		return { kind: 'image', image: image(source.image, origin) }
	}

	if (source.kind === 'multiImage') {
		return { kind: 'multiImage', images: source.images.map((item) => image(item, origin)) }
	}

	if (source.kind === 'poll' || source.kind === 'quiz') {
		return {
			kind: source.kind,
			totalVotes: source.totalVotes,
			choices: source.choices.map((choice) => ({
				text: choice.text,
				image: image(choice.image, origin),
				isCorrect: choice.isCorrect,
			})),
		}
	}

	if (source.kind === 'video') {
		return { kind: 'video', item: videoAttachment(source.item, origin) }
	}

	if (source.kind === 'playlist') {
		return {
			kind: 'playlist',
			item: { ...source.item, thumbnailUrl: playlistThumbnail(origin, source.item.thumbnailUrl) },
		}
	}

	return source
}

function post(source: PostData, origin: string): NativePost {
	const seconds = decodeDate(source.publishedText)
	const replyCount = parseViewCount(source.replyCount)

	return {
		id: source.id,
		author: source.author,
		authorId: source.authorId,
		authorImage: avatarUrl(source.authorImage, origin),
		content: source.content,
		publishedText: source.publishedText,
		published: seconds === 0 ? null : new Date(seconds * 1000).toISOString(),
		likeCount: parseViewCount(source.likeCount),
		replyCount,
		commentCount: replyCount,
		attachment: source.attachment === null ? null : attachment(source.attachment, origin),
	}
}

/**
 * A channel's posts in the native `{ items, nextCursor }` shape, with proxied image URLs. `cursor`
 * is a previous page's `nextCursor`; anything else is 400 `INVALID_CURSOR`.
 */
export async function getCommunityTab(
	id: string,
	origin: string,
	cursor: string | null = null,
): Promise<CommunityTabPage> {
	const kind = postsCursor(id)
	const token = cursor === null ? null : decodeCursor(kind, cursor).token
	const document = await getCommunityPage(id, token)

	return {
		items: document.posts.map((item) => post(item, origin)),
		nextCursor:
			document.continuation === null ? null : encodeCursor(kind, { token: document.continuation }),
	}
}
