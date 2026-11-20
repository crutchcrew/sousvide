import { defineStories } from '../../stories/define-stories'
import ViewsGlyphExample from './views-glyph.example.astro'

const { meta, story } = defineStories(ViewsGlyphExample)

export default meta

export const InMetaLines = story({
	title: 'In meta lines',
	description:
		'The glyph follows the font size of the line it ends: here the card meta, caption and body sizes after a view count.',
	args: {},
})

export const CardMeta = story({
	title: 'Card meta',
	description: 'The glyph after "17K" in the 13px card meta line.',
	args: { textClasses: ['text-card-meta'] },
})

export const Caption = story({
	title: 'Caption',
	description: 'The glyph after "17K" in the 12px caption line.',
	args: { textClasses: ['text-caption'] },
})
