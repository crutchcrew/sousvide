import { type } from 'arktype'
import { Helpers, YTNodes } from 'youtubei.js'

import { cached } from '#/server/cache'
import { browse } from '#/server/channel'
import { HttpError } from '#/server/http'
import type { SearchPlaylistData, SearchVideoData } from '#/server/invidious/search-types'
import { youtube } from '#/server/youtube'

import { channelIdFromPostParams, COMMUNITY_TAB_PARAMS } from './community-token'
import { collectFeedItems } from './feed-items'

export interface ImageData {
	url: string
	width: number
	height: number
}

export interface ChoiceData {
	text: string
	image: ImageData | null
	isCorrect: boolean
}

export type AttachmentData =
	| { kind: 'image'; image: ImageData | null }
	| { kind: 'multiImage'; images: (ImageData | null)[] }
	| { kind: 'poll' | 'quiz'; totalVotes: string; choices: ChoiceData[] }
	| { kind: 'video'; item: SearchVideoData }
	| { kind: 'playlist'; item: SearchPlaylistData }
	| { kind: 'unknown' }

export interface PostData {
	id: string
	author: string
	authorId: string
	authorImage: string | null
	content: string
	publishedText: string
	likeCount: string
	replyCount: string
	attachment: AttachmentData | null
}

export interface CommunityDocument {
	authorId: string
	singlePost: boolean
	posts: PostData[]
	continuation: string | null
}

const COMMUNITY_TTL_MS = 300_000

export async function getCommunityPage(
	ucid: string,
	continuation: string | null,
): Promise<CommunityDocument> {
	const document = await cached(
		`invidious-community:${ucid}:${continuation ?? ''}`,
		COMMUNITY_TTL_MS,
		async () => {
			const response = await browse(async () => {
				const client = await youtube()

				return client.actions.execute(
					'/browse',
					continuation === null
						? { browseId: ucid, params: COMMUNITY_TAB_PARAMS, parse: true }
						: { continuation, parse: true },
				)
			})

			return parsePosts(ucid, false, [
				...nodesOf(response.contents),
				...nodesOf(response.on_response_received_actions),
				...nodesOf(response.on_response_received_endpoints),
				...nodesOf(response.continuation_contents),
			])
		},
	)

	return document
}

export async function getCommunityPost(ucid: string, postId: string): Promise<CommunityDocument> {
	const document = await cached(`invidious-post:${ucid}:${postId}`, COMMUNITY_TTL_MS, async () => {
		const feed = await browse(async () => {
			const client = await youtube()

			return client.getPost(postId, ucid)
		})

		return parsePosts(ucid, true, [
			...nodesOf(feed.page.contents),
			...nodesOf(feed.page.on_response_received_endpoints),
		])
	})

	return document
}

const resolvedParams = type({ params: 'string' })

/* Posts addressed by id alone are resolved through their share URL, as upstream does. */
export async function resolvePostChannel(postId: string): Promise<string | null> {
	const endpoint = await browse(async () => {
		const client = await youtube()

		return client.resolveURL(`https://www.youtube.com/post/${postId}`)
	})

	const payload = resolvedParams(endpoint.payload)

	return payload instanceof type.errors ? null : channelIdFromPostParams(payload.params)
}

type NodeSource = Helpers.SuperParsedResult | readonly Helpers.YTNode[] | Helpers.YTNode | undefined

function nodesOf(source: NodeSource): Helpers.YTNode[] {
	if (source === undefined) {
		return []
	}

	if (source instanceof Helpers.SuperParsedResult) {
		if (source.is_null) {
			return []
		}

		return source.is_array ? source.array() : [source.item()]
	}

	return source instanceof Helpers.YTNode ? [source] : [...source]
}

function parsePosts(
	ucid: string,
	singlePost: boolean,
	roots: readonly Helpers.YTNode[],
): CommunityDocument {
	const posts: PostData[] = []
	const messages: string[] = []
	const tokens: string[] = []
	const seen = new Set<Helpers.YTNode>()

	function visit(node: Helpers.YTNode): void {
		if (seen.has(node)) {
			return
		}

		seen.add(node)

		if (node instanceof YTNodes.BackstagePost) {
			posts.push(postData(node))

			return
		}

		if (node instanceof YTNodes.Message) {
			messages.push(node.text.toString())
		}

		if (node instanceof YTNodes.ContinuationItem && !singlePost) {
			tokens.push(continuationToken(node) ?? '')
		}

		for (const value of Object.values(node)) {
			for (const child of Array.isArray(value) ? value : [value]) {
				if (child instanceof Helpers.YTNode) {
					visit(child)
				}
			}
		}
	}

	for (const root of roots) {
		visit(root)
	}

	/* Src/invidious/channels/community.cr: a lone message is YouTube's error, otherwise the page is just empty. */
	const message = messages.at(0)

	if (posts.length === 0 && message !== undefined) {
		const missing = message === 'This channel does not exist.'

		throw new HttpError(missing ? 404 : 500, missing ? 'NOT_FOUND' : 'UPSTREAM', message)
	}

	return {
		authorId: ucid,
		singlePost,
		posts,
		continuation: tokens.findLast((token) => token !== '') ?? null,
	}
}

const tokenPayload = type({ token: 'string' })

function continuationToken(item: YTNodes.ContinuationItem): string | null {
	const payload = tokenPayload(item.endpoint.payload)

	return payload instanceof type.errors ? null : payload.token
}

function firstImage(thumbnails: readonly { url: string; width: number; height: number }[]) {
	const first = thumbnails.at(0)

	return first === undefined ? null : { url: first.url, width: first.width, height: first.height }
}

function postData(post: YTNodes.BackstagePost): PostData {
	const buttons = post.action_buttons
	const { like_button: like, reply_button: reply } = buttons ?? {}

	return {
		id: post.id,
		author: post.author.name,
		authorId: post.author.id,
		authorImage: post.author.thumbnails[0]?.url ?? null,
		content: post.content.toString(),
		publishedText: post.published.toString(),
		likeCount: likeText(like),
		replyCount: reply?.text ?? '0',
		attachment: post.attachment ? attachmentData(post.attachment) : null,
	}
}

function attachmentData(node: Helpers.YTNode): AttachmentData {
	if (node instanceof YTNodes.BackstageImage) {
		return { kind: 'image', image: firstImage(node.image) }
	}

	if (node instanceof YTNodes.PostMultiImage) {
		return { kind: 'multiImage', images: node.images.map((entry) => firstImage(entry.image)) }
	}

	if (node instanceof YTNodes.Poll) {
		return {
			kind: 'poll',
			totalVotes: node.total_votes?.toString() ?? '0',
			choices: node.choices.map((entry) => ({
				text: entry.text.toString(),
				image: entry.image ? firstImage(entry.image) : null,
				isCorrect: false,
			})),
		}
	}

	if (node instanceof YTNodes.Quiz) {
		return {
			kind: 'quiz',
			totalVotes: node.total_votes.toString(),
			choices: node.choices.map((entry) => ({
				text: entry.text.toString(),
				image: null,
				isCorrect: entry.is_correct,
			})),
		}
	}

	const entry = collectFeedItems([node]).at(0)

	if (entry?.kind === 'video' || entry?.kind === 'shorts') {
		return { kind: 'video', item: entry.item }
	}

	return entry?.kind === 'playlist' ? { kind: 'playlist', item: entry.item } : { kind: 'unknown' }
}

/* The accessibility label carries the exact count, like upstream reads; the short text is the fallback. */
function likeText(button: YTNodes.ToggleButton | null | undefined): string {
	if (button?.like_count !== undefined && Number.isFinite(button.like_count)) {
		return String(button.like_count)
	}

	return button?.short_like_count ?? '0'
}
