import { describe, expect, it } from 'bun:test'

import { Parser, YTNodes } from 'youtubei.js'

import { readCount, readHeader } from './channel'

const videoIcon = {
	startIndex: 5,
	length: 0,
	element: {
		type: {
			imageType: {
				image: {
					sources: [
						{
							customImageSource: {
								youtubeIconSource: { clientResource: { icon: 'YTICON_OUTLINE_VIDEO_S24' } },
							},
						},
					],
				},
			},
		},
	},
	alignment: 'ALIGNMENT_VERTICAL_CENTER',
}

/** A modern channel header cut to its metadata rows, one part per entry. */
function pageHeader(parts: { content: string; attachmentRuns?: unknown[] }[]) {
	const header = Parser.parseItem(
		{
			pageHeaderRenderer: {
				pageTitle: 'alt-J',
				content: {
					pageHeaderViewModel: {
						metadata: {
							contentMetadataViewModel: {
								metadataRows: [{ metadataParts: parts.map((text) => ({ text })) }],
							},
						},
					},
				},
			},
		},
		YTNodes.PageHeader,
	)

	return header ?? undefined
}

describe('channel header', () => {
	describe('readHeader', () => {
		it('reads the counts YouTube labels with words', () => {
			const header = pageHeader([
				{ content: '@altj' },
				{ content: '1.23M subscribers' },
				{ content: '196 videos' },
			])

			expect(readHeader(header)).toMatchObject({
				subscribersText: '1.23M subscribers',
				videosText: '196 videos',
			})
		})

		it('splits the counts YouTube marks with icons at the video icon', () => {
			// As YouTube sent it for alt-J on 2026-12-19: a person icon leads, the video icon sits at 5.
			const header = pageHeader([
				{ content: '@altj' },
				{ content: '1.23M196', attachmentRuns: [videoIcon] },
			])

			expect(readHeader(header)).toMatchObject({ subscribersText: '1.23M', videosText: '196' })
		})

		it('splits the icon counts beside a handle that ends in a label', () => {
			const header = pageHeader([
				{ content: '@studio-videos' },
				{ content: '1.23M196', attachmentRuns: [videoIcon] },
			])

			expect(readHeader(header)).toMatchObject({ subscribersText: '1.23M', videosText: '196' })
		})

		it('reads only the videos when the subscriber count is hidden', () => {
			const header = pageHeader([
				{ content: '196', attachmentRuns: [{ ...videoIcon, startIndex: 0 }] },
			])

			expect(readHeader(header)).toMatchObject({ subscribersText: undefined, videosText: '196' })
		})

		it('reads nothing from a part without words or a video icon', () => {
			expect(readHeader(pageHeader([{ content: '@altj' }]))).toMatchObject({
				subscribersText: undefined,
				videosText: undefined,
			})
		})
	})

	describe('readCount', () => {
		it('reads a count, and none from an empty text', () => {
			expect(readCount('1.23M')).toBe(1_230_000)
			expect(readCount('196 videos')).toBe(196)
			expect(readCount('')).toBeNull()
		})
	})
})
