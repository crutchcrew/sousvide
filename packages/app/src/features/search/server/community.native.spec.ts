import { afterEach, describe, expect, it, setSystemTime, spyOn } from 'bun:test'

import * as community from './community'
import { getCommunityTab } from './community.native'

const ORIGIN = 'https://video.example'

const SIGNED_IMAGE = /^https:\/\/video\.example\/ggpht\/.*\?sve=\d+&sigh=/u

const image = { url: 'https://yt3.ggpht.com/post=w1080-h720-p-nd-v0', width: 1080, height: 720 }

describe('getCommunityTab', () => {
	it('signs the image of an image post, a multi-image post and a poll choice', async () => {
		const base = {
			author: 'Alice',
			authorId: 'UCroutesxxxxxxxxxxxxxxxx',
			authorImage: null,
			content: '',
			publishedText: 'now',
			likeCount: '0',
			replyCount: '0',
		}

		spyOn(community, 'getCommunityPage').mockResolvedValue({
			authorId: base.authorId,
			singlePost: false,
			continuation: null,
			posts: [
				{ ...base, id: 'Ugimage', attachment: { kind: 'image', image } },
				{ ...base, id: 'Ugmulti', attachment: { kind: 'multiImage', images: [image, image] } },
				{
					...base,
					id: 'Ugpoll',
					attachment: {
						kind: 'poll',
						totalVotes: '2',
						choices: [{ text: 'A', image, isCorrect: false }],
					},
				},
			],
		})

		const { items } = await getCommunityTab(base.authorId, ORIGIN)

		const urls = items.flatMap(({ attachment }) => {
			if (attachment?.kind === 'image') {
				return [attachment.image?.url]
			}

			if (attachment?.kind === 'multiImage') {
				return attachment.images.map((item) => item?.url)
			}

			return attachment?.kind === 'poll' ? attachment.choices.map((item) => item.image?.url) : []
		})

		expect(urls).toHaveLength(4)

		for (const url of urls) {
			expect(url).toMatch(SIGNED_IMAGE)
		}

		expect(items[0]).toMatchObject({ attachment: { image: { width: 640, height: 427 } } })
	})

	describe('published', () => {
		afterEach(() => {
			setSystemTime()
		})

		it('decodes the relative text to an ISO time and leaves an unknown text null', async () => {
			setSystemTime(new Date('2026-06-15T12:00:00Z'))

			const base = {
				author: 'Alice',
				authorId: 'UCroutesxxxxxxxxxxxxxxxx',
				authorImage: null,
				content: 'Hi',
				likeCount: '0',
				replyCount: '3',
				attachment: null,
			}

			spyOn(community, 'getCommunityPage').mockResolvedValue({
				authorId: base.authorId,
				singlePost: false,
				continuation: null,
				posts: [
					{ ...base, id: 'Ugdays', publishedText: '3 days ago' },
					{ ...base, id: 'Ugedited', publishedText: '3 days ago (edited)' },
					{ ...base, id: 'Ugnow', publishedText: 'now' },
				],
			})

			const { items } = await getCommunityTab(base.authorId, ORIGIN)

			expect(items).toMatchObject([
				{ publishedText: '3 days ago', published: '2026-06-12T12:00:00.000Z', commentCount: 3 },
				{ published: '2026-06-12T12:00:00.000Z' },
				{ publishedText: 'now', published: null },
			])
		})
	})
})
