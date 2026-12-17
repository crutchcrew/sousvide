import { describe, expect, it } from 'bun:test'

import { Parser } from 'youtubei.js'

import { rssUploads } from '#/features/channel/canary'
import { parseVideoRenderer } from '#/server/video-card'
import { youtubeSearchVideoFactory } from '#tests/factories/youtube'

import { assertSchema, searchVideoCards, videoCards } from './canary'

function thrown(run: () => void): Error {
	try {
		run()
	} catch (error) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		return error as Error
	}

	throw new Error('expected a shape error')
}

const upload = {
	id: 'DLOQOUWmRpI',
	channelId: 'UCXuqSBlHAE6Xw-yeJA0Tunw',
	title: 'A video',
	uploadedAt: 1_700_000_000_000,
	views: 10,
}

const uploads = [upload, upload, upload]

// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
function card(overrides: Record<string, unknown> = {}) {
	return {
		id: 'DLOQOUWmRpI',
		title: 'A video',
		type: 'video',
		views: 5,
		duration: 120,
		publishedAt: 1_700_000_000_000,
		channel: { id: 'UCXuqSBlHAE6Xw-yeJA0Tunw' },
		...overrides,
	}
}

describe('parser canary', () => {
	describe('assertSchema', () => {
		it('passes a valid value and throws a shape error naming the bad path', () => {
			assertSchema(rssUploads, uploads)

			const error = thrown(() => {
				assertSchema(rssUploads, [upload, { ...upload, views: -1 }, upload])
			})

			expect(error.name).toBe('CanaryShapeError')
			expect(error.message).toContain('[1].views')
		})

		it('trims long summaries', () => {
			const bad = Array.from({ length: 30 }, () => ({ ...upload, title: ' ', views: -1 }))
			expect(
				thrown(() => {
					assertSchema(rssUploads, bad)
				}).message.length,
			).toBeLessThanOrEqual(200)
		})
	})

	describe('rss schema', () => {
		it('requires at least three entries', () => {
			expect(
				thrown(() => {
					assertSchema(rssUploads, [upload])
				}).message,
			).toContain('at least 3 items')
		})

		it('rejects an empty title and an invalid id', () => {
			expect(
				thrown(() => {
					assertSchema(rssUploads, [upload, upload, { ...upload, title: ' ' }])
				}).message,
			).toContain('[2].title')
			expect(
				thrown(() => {
					assertSchema(rssUploads, [{ ...upload, id: 'x' }, upload, upload])
				}).message,
			).toContain('[0].id')
		})
	})

	describe('videoCards schema', () => {
		const cards = [card(), card(), card()]

		it('accepts valid cards, with a null channel id when not required', () => {
			assertSchema(videoCards, cards)
			assertSchema(videoCards, [card({ channel: { id: null } }), card(), card()])
			assertSchema(searchVideoCards, cards)
		})

		it('rejects a bad view count with its path', () => {
			expect(
				thrown(() => {
					assertSchema(videoCards, [card(), card({ views: -1 }), card()])
				}).message,
			).toContain('[1].views')
		})

		it('requires a channel id only for search cards', () => {
			const withoutChannel = [card({ channel: { id: null } }), card(), card()]
			expect(
				thrown(() => {
					assertSchema(searchVideoCards, withoutChannel)
				}).message,
			).toContain('[0].channel.id')
		})

		it('accepts a parsed collaboration card, which names its main channel', () => {
			const collaborators = [
				{ id: 'UCXuqSBlHAE6Xw-yeJA0Tunw', name: 'Linus Tech Tips', handle: 'LinusTechTips' },
				{ id: 'UCBur6ZOAqhjRs9PadDArozQ', name: 'BocaBola', handle: 'BocaBola_' },
			]

			const parsed = parseVideoRenderer(
				Parser.parseItem(youtubeSearchVideoFactory.transient({ collaborators }).build()),
			)

			assertSchema(searchVideoCards, [parsed, card(), card()])
		})

		it('still rejects a parsed card with no channel at all', () => {
			const parsed = parseVideoRenderer({
				type: 'Video',
				video_id: 'DLOQOUWmRpI',
				title: { text: 'A video' },
				author: { name: 'Nobody' },
			})

			expect(
				thrown(() => {
					assertSchema(searchVideoCards, [parsed, card(), card()])
				}).message,
			).toContain('[0].channel.id')
		})

		it('requires a parsed duration on a recorded video', () => {
			const noDurations = [
				card({ duration: null }),
				card({ duration: null }),
				card({ duration: null }),
			]

			expect(
				thrown(() => {
					assertSchema(videoCards, noDurations)
				}).message,
			).toContain('duration')
		})
	})
})
