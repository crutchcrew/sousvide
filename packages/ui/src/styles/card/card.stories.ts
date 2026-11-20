import { defineStories } from '../../stories/define-stories'
import CardExample from './card.example.astro'

const { meta, story } = defineStories(CardExample)

export default meta

export const Outline = story({
	title: 'Outline',
	description: 'A bordered surface holds a heading and supporting text.',
	args: { variant: 'outline', heading: 'Kitchen notes', content: 'A surface for content.' },
})

export const Plain = story({
	title: 'Plain',
	description: 'A plain surface holds content without an edge.',
	args: { variant: 'plain', heading: 'Kitchen notes', content: 'A surface for content.' },
})
