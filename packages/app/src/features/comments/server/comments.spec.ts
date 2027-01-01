// oxlint-disable eslint/max-lines -- The grouped imports pushed this file past the limit.
import { describe, expect, it } from 'bun:test'

import { YTNodes, type Helpers } from 'youtubei.js'

import { assertContract } from '#/server/invidious/contracts/assert'
import { commentsContract } from '#/server/invidious/contracts/comments'

import { parseCommentsPage } from './comments'
import { commentsJson } from './comments.invidious'

function view(
	commentId: string,
	extra: {
		hearted?: boolean
		edited?: boolean
		content?: { content: string; commandRuns?: unknown[] }
	} = {},
) {
	const node = new YTNodes.CommentView({
		commentId,
		pinnedText: commentId === 'c1' ? {} : undefined,
	})

	node.applyMutations(
		{
			properties: {
				content: extra.content ?? { content: `Hi https://example.com <b>${commentId}</b>` },
				publishedTime: extra.edited === true ? '3 years ago (edited)' : '2 days ago',
			},
			author: {
				displayName: '@chef',
				channelId: 'UCchef0000000000000000',
				isCreator: true,
				isVerified: true,
				avatarThumbnailUrl: 'https://yt3.ggpht.com/avatar=s88-c-k',
				sponsorBadgeUrl: 'https://yt3.ggpht.com/badge',
			},
			toolbar: {
				likeCountNotliked: '1.2K',
				replyCount: '4',
				creatorThumbnailUrl: 'https://yt3.ggpht.com/creator=s48',
				heartActiveTooltip: '❤ by Chef',
			},
		},
		{ heartState: extra.hearted === true ? 'TOOLBAR_HEART_STATE_HEARTED' : 'NONE' },
	)

	return node
}

function continuationItem(token: string) {
	return new YTNodes.ContinuationItem({
		continuationEndpoint: {
			continuationCommand: { token, request: 'CONTINUATION_REQUEST_TYPE_WATCH_NEXT' },
		},
	})
}

function thread(comment: YTNodes.CommentView, replies: string | null) {
	const node = new YTNodes.CommentThread({})
	node.comment = comment
	node.comment_replies_data =
		replies === null
			? null
			: Object.assign(new YTNodes.CommentReplies({}), { sub_threads: [continuationItem(replies)] })

	return node
}

function action(contents: Helpers.YTNode[]) {
	return Object.assign(new YTNodes.AppendContinuationItemsAction({}), { contents })
}

describe('comments', () => {
	it('serializes a comments page to the contract with replies, hearts and edits', () => {
		const header = Object.assign(new YTNodes.CommentsHeader({}), {
			comments_count: { toString: () => '12,345 Comments' },
		})

		const endpoints = [
			action([header]),
			action([
				thread(view('c1', { hearted: true }), 'reply-token'),
				view('c2', { edited: true }),
				continuationItem('next-token'),
			]),
		]

		const document = parseCommentsPage('abcdefghijk', { on_response_received_endpoints: endpoints })

		const body = commentsJson(document, 'https://sousvide.test')
		assertContract(commentsContract, body)
		expect(body).toMatchObject({
			commentCount: 12_345,
			videoId: 'abcdefghijk',
			continuation: 'next-token',
			comments: [
				{
					commentId: 'c1',
					author: '@chef',
					authorId: 'UCchef0000000000000000',
					authorUrl: '/channel/UCchef0000000000000000',
					verified: true,
					authorIsChannelOwner: true,
					isSponsor: true,
					likeCount: 1200,
					isPinned: true,
					isEdited: false,
					publishedText: '2 days ago',
					contentHtml:
						'Hi <a href="https://example.com" rel="noreferrer noopener nofollow" target="_blank">https://example.com</a> &lt;b&gt;c1&lt;/b&gt;',
					creatorHeart: { creatorName: 'Chef' },
					replies: { replyCount: 4, continuation: 'reply-token' },
				},
				{ commentId: 'c2', isPinned: false, isEdited: true, publishedText: '3 years ago' },
			],
		})
		expect(body.comments[0]?.sponsorIconUrl).toMatch(
			/^https:\/\/sousvide\.test\/ggpht\/badge=s32\?sve=\d+&sigh=/u,
		)
		expect(JSON.stringify(body)).not.toMatch(/ggpht\.com|googleusercontent\.com/u)
		expect(body.comments[1]).not.toHaveProperty('replies')
		expect(document.comments[0]?.publishedAt).toBeInstanceOf(Date)
	})

	it('splits the body into runs with links and timestamps and keeps an empty body empty', () => {
		const body = 'Jump to 0:42 or see https://example.com now'

		const linked = view('c1', {
			content: {
				content: body,
				commandRuns: [
					{
						startIndex: 8,
						length: 4,
						onTap: {
							innertubeCommand: {
								commandMetadata: {
									webCommandMetadata: {
										url: '/watch?v=abcdefghijk&t=42s',
										webPageType: 'WEB_PAGE_TYPE_WATCH',
									},
								},
								watchEndpoint: { videoId: 'abcdefghijk', startTimeSeconds: 42 },
							},
						},
					},
					{
						startIndex: 20,
						length: 19,
						onTap: {
							innertubeCommand: {
								commandMetadata: {
									webCommandMetadata: {
										url: 'https://example.com',
										webPageType: 'WEB_PAGE_TYPE_UNKNOWN',
									},
								},
								urlEndpoint: { url: 'https://example.com' },
							},
						},
					},
				],
			},
		})

		const empty = view('c2', { content: { content: '' } })

		const document = parseCommentsPage('abcdefghijk', {
			on_response_received_endpoints: [action([linked, empty])],
		})

		expect(document.comments).toMatchObject([
			{
				content: body,
				runs: [
					{ text: 'Jump to ' },
					{ text: '0:42', url: '/watch?v=abcdefghijk&t=42', startSeconds: 42 },
					{ text: ' or see ' },
					{ text: 'https://example.com', url: 'https://example.com' },
					{ text: ' now' },
				],
			},
			{ content: '', runs: [] },
		])

		expect(document.comments[0]?.runs[3]).not.toHaveProperty('startSeconds')
		expect(commentsJson(document, 'https://sousvide.test').comments[1]).toMatchObject({
			content: 'N/A',
		})
	})

	it('points links at the instance or the external site and never at Google', () => {
		const links = [
			{
				text: 'https://bit.ly/4inH1fU',
				url: 'https://www.youtube.com/redirect?event=comments&redir_token=QUFFLUhqbg&q=https%3A%2F%2Fbit.ly%2F4inH1fU',
			},
			{
				text: 'https://www.youtube.com/@RingConnOfficial',
				url: 'https://www.youtube.com/@RingConnOfficial',
			},
			{ text: 'https://youtu.be/abc?t=42', url: 'https://youtu.be/abc?t=42' },
			{ text: 'https://www.youtube.com/t/terms', url: 'https://www.youtube.com/t/terms' },
			{ text: 'https://example.com/x', url: 'https://example.com/x' },
			{ text: '1:45', url: '/watch?v=abcdefghijk&t=105s', seek: 105 },
		]

		let content = ''

		const commandRuns = links.map(({ text, url, seek }) => {
			const startIndex = content.length

			content += `${text} `

			return {
				startIndex,
				length: text.length,
				onTap: {
					innertubeCommand: {
						commandMetadata: { webCommandMetadata: { url } },
						...(seek === undefined
							? { urlEndpoint: { url } }
							: { watchEndpoint: { videoId: 'abcdefghijk', startTimeSeconds: seek } }),
					},
				},
			}
		})

		const comment = view('c1', { content: { content: content.trimEnd(), commandRuns } })

		const document = parseCommentsPage('abcdefghijk', {
			on_response_received_endpoints: [action([comment])],
		})

		const linked = document.comments[0]?.runs.filter((run) => run.text !== ' ')

		expect(linked).toEqual([
			{ text: 'https://bit.ly/4inH1fU', url: 'https://bit.ly/4inH1fU' },
			{ text: 'https://www.youtube.com/@RingConnOfficial', url: '/@RingConnOfficial' },
			{ text: 'https://youtu.be/abc?t=42', url: '/watch?v=abc&t=42' },
			{ text: 'https://www.youtube.com/t/terms' },
			{ text: 'https://example.com/x', url: 'https://example.com/x' },
			{ text: '1:45', url: '/watch?v=abcdefghijk&t=105', startSeconds: 105 },
		])
	})

	it('starts a 0:00 timestamp at 0 when YouTube omits the zero start', () => {
		const links = [
			{ text: '0:00', url: 'https://www.youtube.com/watch?v=abcdefghijk' },
			{ text: 'https://youtu.be/abcdefghijk', url: 'https://youtu.be/abcdefghijk' },
		]

		let content = ''

		const commandRuns = links.map(({ text, url }) => {
			const startIndex = content.length

			content += `${text} `

			return {
				startIndex,
				length: text.length,
				onTap: {
					innertubeCommand: {
						commandMetadata: { webCommandMetadata: { url } },
						watchEndpoint: { videoId: 'abcdefghijk' },
					},
				},
			}
		})

		const comment = view('c1', { content: { content: content.trimEnd(), commandRuns } })

		const document = parseCommentsPage('abcdefghijk', {
			on_response_received_endpoints: [action([comment])],
		})

		const linked = document.comments[0]?.runs.filter((run) => run.text !== ' ')

		expect(linked).toEqual([
			{ text: '0:00', url: '/watch?v=abcdefghijk', startSeconds: 0 },
			{ text: 'https://youtu.be/abcdefghijk', url: '/watch?v=abcdefghijk' },
		])
	})

	it('reads an abbreviated header count', () => {
		const header = Object.assign(new YTNodes.CommentsHeader({}), {
			comments_count: { toString: () => '2.4M' },
		})

		const document = parseCommentsPage('abcdefghijk', {
			on_response_received_endpoints: [action([header])],
		})

		expect(document.commentCount).toBe(2_400_000)
	})

	it('answers an empty page as upstream does and 404s a page without actions', () => {
		const empty = parseCommentsPage('abcdefghijk', { on_response_received_endpoints: [action([])] })

		expect(commentsJson(empty, 'https://sousvide.test')).toEqual({ comments: [] })
		expect(() => parseCommentsPage('abcdefghijk', {})).toThrow('Comments not found.')
	})
})
