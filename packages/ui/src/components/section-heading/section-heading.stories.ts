import { defineStories } from '../../stories/define-stories'
import SectionHeadingExample from './section-heading.example.astro'

const { meta, story } = defineStories(SectionHeadingExample)

export default meta

export const Default = story({
	title: 'Default',
	description: 'Section headings support levels two and three.',
	args: { variant: 'default' },
})

export const Eyebrow = story({
	title: 'Eyebrow',
	description: 'A group label inside a list, such as a day in history.',
	args: { variant: 'eyebrow' },
})
