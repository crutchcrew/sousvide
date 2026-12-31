import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Parser, type Innertube } from 'youtubei.js'

import { assertContract } from '#/server/invidious/contracts/assert'
import { communityContract } from '#/server/invidious/contracts/community'
import * as youtubeModule from '#/server/youtube'

import { GET as community } from './channels/[ucid]/community'
import { GET as posts } from './channels/[ucid]/posts'
import { GET as post } from './post/[id]'

const UCID = 'UCchef000000000000000000'

/* Field 56 of the post params holds the channel id as its field 2. */
const POST_PARAMS =
	'wgNAEhhVQ2NoZWYwMDAwMDAwMDAwMDAwMDAwMDAaClVna3hQb3N0SWRaGFVDY2hlZjAwMDAwMDAwMDAwMDAwMDAwMA=='

function rawPost<Attachment>(postId: string, attachment: Attachment) {
	return {
		backstagePostThreadRenderer: {
			post: {
				backstagePostRenderer: {
					postId,
					authorText: { runs: [{ text: 'Chef' }] },
					authorEndpoint: { browseEndpoint: { browseId: UCID } },
					authorThumbnail: {
						thumbnails: [{ url: 'https://yt3.ggpht.com/avatar=s48-c-k', width: 48, height: 48 }],
					},
					contentText: { runs: [{ text: 'Dinner https://example.com' }] },
					publishedTimeText: { runs: [{ text: '2 days ago (edited)' }] },
					actionButtons: {
						commentActionButtonsRenderer: {
							likeButton: {
								toggleButtonRenderer: {
									defaultIcon: { iconType: 'LIKE' },
									defaultText: {
										simpleText: '1.2K',
										accessibility: { accessibilityData: { label: '1,234 likes' } },
									},
								},
							},
							replyButton: { buttonRenderer: { text: { simpleText: '5' } } },
						},
					},
					backstageAttachment: attachment,
				},
			},
		},
	}
}

function client(response: ReturnType<typeof Parser.parseResponse>) {
	const execute = mock().mockResolvedValue(response)
	const getPost = mock().mockResolvedValue({ page: response })
	const resolveURL = mock().mockResolvedValue({ payload: { params: POST_PARAMS } })
	// SAFETY: The fake implements only the client calls the community loader makes.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A partial client stub cannot implement the private client surface.
	const stub = { actions: { execute }, getPost, resolveURL } as unknown as Innertube
	spyOn(youtubeModule, 'youtube').mockResolvedValue(stub)

	return { execute, getPost, resolveURL }
}

function context(path: string, params: Record<string, string>, query = '') {
	const request = new Request(`https://sousvide.test/api/v1/${path}${query}`)

	return { request, url: new URL(request.url), params, locals: { user: null } }
}

describe('community', () => {
	afterEach(() => {
		mock.restore()
	})

	it('serves the community tab with image, poll and quiz attachments and a continuation', async () => {
		const response = Parser.parseResponse({
			contents: {
				twoColumnBrowseResultsRenderer: {
					tabs: [
						{
							tabRenderer: {
								content: {
									sectionListRenderer: {
										contents: [
											{
												itemSectionRenderer: {
													contents: [
														rawPost('Ugkx1', {
															backstageImageRenderer: {
																image: {
																	thumbnails: [
																		{
																			url: 'https://yt3.ggpht.com/pic=w640-h360-p-nd',
																			width: 640,
																			height: 360,
																		},
																	],
																},
																command: {},
															},
														}),
														rawPost('Ugkx2', {
															pollRenderer: {
																totalVotes: { simpleText: '1.5K votes' },
																choices: [{ text: { runs: [{ text: 'Yes' }] } }],
															},
														}),
														rawPost('Ugkx3', {
															quizRenderer: {
																totalVotes: { simpleText: '12 votes' },
																choices: [{ text: { runs: [{ text: 'A' }] }, isCorrect: true }],
															},
														}),
														{
															continuationItemRenderer: {
																continuationEndpoint: {
																	continuationCommand: { token: 'next-posts' },
																},
															},
														},
													],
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
		})

		const stub = client(response)

		const result = await community(
			context(`channels/${UCID}/community`, { ucid: UCID }),
			true,
			true,
		)

		const body = await result.json()
		await community(context('c', { ucid: UCID }, '?continuation=next-posts'), true, true)

		assertContract(communityContract, body)
		expect(body).toMatchObject({
			authorId: UCID,
			continuation: 'next-posts',
			comments: [
				{
					commentId: 'Ugkx1',
					author: 'Chef',
					authorId: UCID,
					authorUrl: `/channel/${UCID}`,
					authorIsChannelOwner: true,
					isEdited: true,
					publishedText: '2 days ago',
					likeCount: 1234,
					replyCount: 5,
					attachment: {
						type: 'image',
						imageThumbnails: [
							{ url: 'https://sousvide.test/ggpht/pic=s320', width: 320, height: 180 },
							{ width: 560, height: 315 },
							{ width: 640, height: 360 },
							{ width: 1280, height: 720 },
							{ width: 2000, height: 1125 },
						],
					},
				},
				{ attachment: { type: 'poll', totalVotes: 1500, choices: [{ text: 'Yes' }] } },
				{ attachment: { type: 'quiz', totalVotes: 12, choices: [{ text: 'A', isCorrect: true }] } },
			],
		})
		expect(stub.execute.mock.calls).toMatchObject([
			['/browse', { browseId: UCID, params: 'EgVwb3N0c_IGBAoCSgA%3D' }],
			['/browse', { continuation: 'next-posts' }],
		])
	})

	it('answers the posts path with what the community path answers', async () => {
		const tab = {
			tabRenderer: {
				content: {
					sectionListRenderer: {
						contents: [{ itemSectionRenderer: { contents: [rawPost('UgkxAlias', null)] } }],
					},
				},
			},
		}

		client(Parser.parseResponse({ contents: { twoColumnBrowseResultsRenderer: { tabs: [tab] } } }))

		const [byCommunity, byPosts] = await Promise.all([
			community(context(`channels/${UCID}/community`, { ucid: UCID }), true, true),
			posts(context(`channels/${UCID}/posts`, { ucid: UCID }), true, true),
		])

		const body: unknown = await byPosts.json()
		const expected: unknown = await byCommunity.json()

		/* The page is cached per channel, so which posts it holds depends on the specs before this one. */
		assertContract(communityContract, body)
		assertContract(communityContract, expected)
		expect({ status: byPosts.status, body }).toEqual({ status: 200, body: expected })
	})

	it('serves one post, resolving the channel from the post id when ucid is missing', async () => {
		const response = Parser.parseResponse({
			contents: {
				twoColumnBrowseResultsRenderer: {
					tabs: [
						{
							tabRenderer: {
								content: {
									sectionListRenderer: {
										contents: [{ itemSectionRenderer: { contents: [rawPost('UgkxPostId', {})] } }],
									},
								},
							},
						},
					],
				},
			},
		})

		const stub = client(response)
		const result = await post(context('post/UgkxPostId', { id: 'UgkxPostId' }), true, true)
		const body = await result.json()

		assertContract(communityContract, body)
		expect(body).toMatchObject({
			authorId: UCID,
			singlePost: true,
			comments: [{ commentId: 'UgkxPostId' }],
		})
		expect(stub.getPost.mock.calls).toEqual([['UgkxPostId', UCID]])
	})

	it('rejects a post whose channel cannot be resolved', async () => {
		const stub = client(Parser.parseResponse({}))
		stub.resolveURL.mockResolvedValue({ payload: {} })
		const result = await post(context('post/bad', { id: 'bad' }), true, true)

		expect({ status: result.status, body: await result.json() }).toEqual({
			status: 400,
			body: { error: 'Invalid post ID' },
		})
	})
})
