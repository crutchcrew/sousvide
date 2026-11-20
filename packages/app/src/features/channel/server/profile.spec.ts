import { describe, expect, it } from 'bun:test'

import { Parser, YTNodes } from 'youtubei.js'

import { channelTags, channelVerified } from './profile'

/** A modern channel header as YouTube sent it for Blender on 2026-11-09, cut to the title. */
function pageHeader(name: string, verified: boolean) {
	const checkMark = {
		startIndex: name.length,
		length: 0,
		element: {
			type: {
				imageType: {
					image: {
						sources: [
							{ clientResource: { imageName: 'CHECK_CIRCLE_FILLED' }, width: 24, height: 24 },
						],
					},
				},
			},
		},
		alignment: 'ALIGNMENT_VERTICAL_CENTER',
	}

	return Parser.parseItem(
		{
			pageHeaderRenderer: {
				pageTitle: name,
				content: {
					pageHeaderViewModel: {
						title: {
							dynamicTextViewModel: {
								text: { content: name, attachmentRuns: verified ? [checkMark] : [] },
							},
						},
					},
				},
			},
		},
		YTNodes.PageHeader,
	)
}

describe('channel profile', () => {
	describe('channelVerified', () => {
		it('reads the check mark attached to a modern header title', () => {
			expect(channelVerified(pageHeader('Blender', true))).toBe(true)
			expect(channelVerified(pageHeader('Someone', false))).toBe(false)
		})
	})

	describe('channelTags', () => {
		it('splits the keywords string and keeps quoted phrases whole', () => {
			expect(channelTags('blender "Blender Foundation" 3d "free software"')).toEqual([
				'blender',
				'Blender Foundation',
				'3d',
				'free software',
			])
		})

		it('keeps a list as it is and an empty string empty', () => {
			expect(channelTags(['a', 'b c'])).toEqual(['a', 'b c'])
			expect(channelTags('  "" ')).toEqual([])
		})
	})
})
