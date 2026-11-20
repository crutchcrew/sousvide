import { defineStories } from '../../stories/define-stories'
import SeparatorExample from './separator.example.astro'

const { meta, story } = defineStories(SeparatorExample)

export default meta

export const Horizontal = story({
	title: 'Horizontal',
	description: 'A horizontal rule separates two rows of content.',
	args: { before: 'Above', after: 'Below' },
})

export const Vertical = story({
	title: 'Vertical',
	description: 'A vertical rule stretches between two items in a row.',
	args: { orientation: 'vertical', before: 'Left', after: 'Right' },
})
