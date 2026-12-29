import { type } from 'arktype'
import { YTNodes, type Helpers, type Misc } from 'youtubei.js'

import { isYoutubeHost, rewriteYoutubeUrl, unwrapYoutubeRedirect } from '#/lib/linkify'
import { handleFromUrl } from '#/lib/youtube-handle'
import { browse } from '#/server/channel'
import { HttpError } from '#/server/http'
import { decodeDate } from '#/server/invidious/decode-date'
import { parseViewCount, youtube } from '#/server/youtube'

import type { CommentRun } from '../shared/comments'

/*
 * The error youtubei.js throws when a comments page carries no `on_response_received_endpoints`.
 * YouTube answers that way when comments are turned off for the video, so the native route reads
 * it as the comments-disabled signal. Match the message, since the library has no typed error.
 */
export const COMMENTS_OFF_MESSAGE = 'The comments page did not have any content'

export function isCommentsDisabledError(error: Error): boolean {
	return error.message.includes(COMMENTS_OFF_MESSAGE)
}

export interface CommentData {
	commentId: string
	author: string
	authorId: string
	/** The channel handle without the `@`, when the author link is a `/@handle` one. */
	authorHandle: string | null
	authorImage: string | null
	verified: boolean
	authorIsChannelOwner: boolean
	sponsorIconUrl: string | null
	likeCount: string
	creatorHeart: { thumbnail: string; name: string } | null
	hearted: boolean
	isPinned: boolean
	/** The plain body, '' when empty. */
	content: string
	/** The body split at its links and timestamps. */
	runs: CommentRun[]
	/** YouTube's relative date, possibly ending in " (edited)". */
	publishedText: string
	/** `publishedText` decoded once, relative to when the comment was fetched. Null when not decodable. */
	publishedAt: Date | null
	replies: { count: string; continuation: string } | null
}

export interface CommentsDocument {
	videoId: string
	commentCount: number | null
	comments: CommentData[]
	continuation: string | null
}

interface Page {
	on_response_received_endpoints?: readonly Helpers.YTNode[]
}

/** One page straight from YouTube, uncached: the importer and the raw-token passthrough call it. */
export async function getComments(
	videoId: string,
	options: { continuation: string | null; sortBy: 'top' | 'new' },
): Promise<CommentsDocument> {
	const page = await loadPage(videoId, options)

	return parseCommentsPage(videoId, page)
}

/* One `next` call per page: the first page builds the sort token, later pages replay the client's. */
async function loadPage(
	videoId: string,
	options: { continuation: string | null; sortBy: 'top' | 'new' },
): Promise<Page> {
	const page = await browse(async () => {
		const client = await youtube()

		if (options.continuation !== null) {
			return client.actions.execute('/next', { continuation: options.continuation, parse: true })
		}

		const comments = await client.getComments(
			videoId,
			options.sortBy === 'new' ? 'NEWEST_FIRST' : 'TOP_COMMENTS',
		)

		return comments.page
	}, 'innertube-next')

	return page
}

export function parseCommentsPage(videoId: string, page: Page): CommentsDocument {
	const actions = (page.on_response_received_endpoints ?? []).filter((node) => hasContents(node))

	if (actions.length === 0) {
		throw new HttpError(404, 'NOT_FOUND', 'Comments not found.')
	}

	const nodes = actions.flatMap((action) => action.contents)
	const header = nodes.find((node) => node instanceof YTNodes.CommentsHeader)

	return {
		videoId,
		commentCount: header ? headerCount(header) : null,
		comments: nodes.flatMap((node) => {
			if (node instanceof YTNodes.CommentThread) {
				return node.comment ? [commentData(videoId, node.comment, threadReplies(node))] : []
			}

			return node instanceof YTNodes.CommentView ? [commentData(videoId, node, null)] : []
		}),
		continuation: continuationToken(nodes),
	}
}

function hasContents(
	node: Helpers.YTNode,
): node is Helpers.YTNode & { contents: Helpers.YTNode[] } {
	return 'contents' in node && Array.isArray(node.contents)
}

const tokenPayload = type({ token: 'string' })

/* The header abbreviates large counts ("2.4M"), so a digits-only parse would read 24. */
function headerCount(header: YTNodes.CommentsHeader): number {
	return parseViewCount(header.comments_count.toString())
}

function continuationToken(nodes: readonly Helpers.YTNode[]): string | null {
	const item = nodes.find((node) => node instanceof YTNodes.ContinuationItem)

	if (item === undefined) {
		return null
	}

	const endpoint = item.button?.endpoint ?? item.endpoint

	const payload = tokenPayload(endpoint.payload)

	return payload instanceof type.errors ? null : payload.token
}

function threadReplies(thread: YTNodes.CommentThread): string | null {
	if (!thread.comment_replies_data) {
		return null
	}

	return continuationToken(thread.comment_replies_data.sub_threads) ?? ''
}

function commentData(
	videoId: string,
	view: YTNodes.CommentView,
	replyToken: string | null,
): CommentData {
	const { author } = view
	const publishedText = view.published_time ?? ''

	return {
		commentId: view.comment_id,
		author: author?.name ?? '',
		authorId: author?.id ?? '',
		authorHandle: handleFromUrl(author?.url),
		authorImage: author?.thumbnails.at(-1)?.url ?? author?.avatar_thumbnail_url ?? null,
		verified: author?.is_verified === true,
		authorIsChannelOwner: view.author_is_channel_owner === true,
		sponsorIconUrl: view.member_badge?.url ?? null,
		likeCount: view.like_count ?? '0',
		creatorHeart: creatorHeart(view),
		hearted: view.is_hearted === true,
		isPinned: view.is_pinned,
		/* Text.toString() turns an empty body into 'N/A'; keep it empty. */
		content: view.content?.text ?? '',
		runs: commentRuns(videoId, view.content),
		publishedText,
		publishedAt: decodePublished(publishedText),
		replies:
			replyToken === null ? null : { count: view.reply_count ?? '0', continuation: replyToken },
	}
}

const EDITED = ' (edited)'

/**
 * The time a relative "2 years ago" text points at, measured from `reference` (the fetch). Decoded
 * once at import and stored: decoding on every read would move the time with the clock.
 */
export function decodePublished(publishedText: string, reference = new Date()): Date | null {
	const text = publishedText.endsWith(EDITED)
		? publishedText.slice(0, -EDITED.length)
		: publishedText

	const seconds = decodeDate(text, reference)

	return seconds === 0 ? null : new Date(seconds * 1000)
}

const watchPayload = type({ 'videoId?': 'string', 'startTimeSeconds?': 'number' })

const timestampPattern = /^(?<hours>\d+:)?\d{1,2}:\d{2}$/u

const runEndpoint = type({ 'name?': 'string', payload: 'unknown', metadata: { 'url?': 'string' } })

/*
 * A client never contacts Google, so a link to YouTube becomes the instance's own path, and one
 * the instance has no page for is dropped (the text stays). YouTube's redirect wrapper is removed
 * first: it leaks a viewer-bound token.
 */
function commentLink(rawUrl: string): string | null {
	let resolved: URL

	try {
		resolved = new URL(rawUrl, 'https://www.youtube.com')
	} catch {
		return null
	}

	const target = unwrapYoutubeRedirect(/^https?:\/\//iu.test(rawUrl) ? rawUrl : resolved.href)
	const instancePath = rewriteYoutubeUrl(target)

	if (instancePath !== null) {
		return instancePath
	}

	const external = new URL(target)

	return (external.protocol === 'http:' || external.protocol === 'https:') &&
		!isYoutubeHost(external)
		? target
		: null
}

function commentRuns(videoId: string, content: Misc.Text | undefined): CommentRun[] {
	const runs = (content?.runs ?? [{ text: content?.text ?? '' }]).filter((run) => run.text !== '')

	return runs.map((run) => {
		const result: CommentRun = { text: run.text }
		const endpoint = 'endpoint' in run ? runEndpoint(run.endpoint) : null

		if (endpoint === null || endpoint instanceof type.errors) {
			return result
		}

		const url = endpoint.metadata.url === undefined ? null : commentLink(endpoint.metadata.url)

		if (url !== null) {
			result.url = url
		}

		const seek = endpoint.name === 'watchEndpoint' ? watchPayload(endpoint.payload) : null

		if (seek !== null && !(seek instanceof type.errors) && (seek.videoId ?? videoId) === videoId) {
			/*
			 * YouTube omits startTimeSeconds when it is 0 (a protobuf default), so a 0:00
			 * timestamp arrives without it. A plain link to this video has no start.
			 */
			const startSeconds =
				seek.startTimeSeconds ?? (timestampPattern.test(run.text) ? 0 : undefined)

			if (startSeconds !== undefined) {
				result.startSeconds = startSeconds
			}
		}

		return result
	})
}

function creatorHeart(view: YTNodes.CommentView): CommentData['creatorHeart'] {
	const { creator_thumbnail_url: thumbnail } = view

	return view.is_hearted === true && thumbnail !== undefined
		? { thumbnail, name: (view.heart_active_tooltip ?? '').replace('❤ by ', '') }
		: null
}
