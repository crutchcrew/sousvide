import { describe, expect, it } from 'bun:test'

import { feedCardFactory } from '#tests/factories/feed-card'

import { hasViewCount, thumbnailBadge } from './video-card'

const SCHEDULED = Date.UTC(2027, 0)

describe('video card', () => {
	describe('thumbnailBadge', () => {
		it('marks a members-only video, ahead of its stream state', () => {
			expect(thumbnailBadge(feedCardFactory.build({ membersOnly: true }))).toBe('members')
			expect(thumbnailBadge(feedCardFactory.build({ membersOnly: true, type: 'livestream' }))).toBe(
				'members',
			)
		})

		it('marks scheduled streams upcoming and scheduled videos as premieres', () => {
			const stream = feedCardFactory.build({ type: 'livestream', scheduledAt: SCHEDULED })
			const premiere = feedCardFactory.build({ type: 'video', scheduledAt: SCHEDULED })

			expect(thumbnailBadge(stream)).toBe('upcoming')
			expect(thumbnailBadge(premiere)).toBe('premiere')
		})

		it('marks live streams and stations live', () => {
			expect(thumbnailBadge(feedCardFactory.build({ type: 'livestream' }))).toBe('live')
			expect(thumbnailBadge(feedCardFactory.build({ type: 'station' }))).toBe('live')
		})

		it('leaves a plain video to its duration', () => {
			expect(thumbnailBadge(feedCardFactory.build())).toBeNull()
		})
	})

	describe('hasViewCount', () => {
		it('treats a members-only video with no views as having no count', () => {
			expect(hasViewCount(feedCardFactory.build({ membersOnly: true, views: 0 }))).toBe(false)
		})

		it('keeps a count a members-only video does carry', () => {
			expect(hasViewCount(feedCardFactory.build({ membersOnly: true, views: 1200 }))).toBe(true)
		})

		it('keeps a public video at zero views', () => {
			expect(hasViewCount(feedCardFactory.build({ views: 0 }))).toBe(true)
		})
	})
})
