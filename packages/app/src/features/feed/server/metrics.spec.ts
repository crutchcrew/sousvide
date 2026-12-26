import { describe, expect, it } from 'bun:test'

import { recommendationShare } from './metrics'

describe('metrics', () => {
	describe('recommendationShare', () => {
		it.each([
			['without clicks', [108, 0, 72, 0], 0.4],
			['after one early click', [108, 1, 72, 0], 0.4],
			['when both are opened as often', [600, 30, 400, 20], 0.4],
			['when only recommendations are opened', [600, 0, 400, 40], 0.6],
			['when only subscriptions are opened', [600, 40, 400, 0], 0.2],
		])('%s', (_, [subImpressions, subClicks, recImpressions, recClicks], share) => {
			expect(
				recommendationShare({ subImpressions, subClicks, recImpressions, recClicks }),
			).toBeCloseTo(share, 10)
		})
	})
})
