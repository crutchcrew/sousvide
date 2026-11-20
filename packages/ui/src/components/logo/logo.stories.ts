import { defineStories } from '../../stories/define-stories'
import LogoExample from './logo.example.astro'

const { meta, story } = defineStories(LogoExample)

export default meta

export const Logo = story({
	title: 'Logo',
	description: 'The brand mark takes its gradient colours from the current scheme.',
	args: { count: 1 },
})

export const RepeatedMarks = story({
	title: 'Repeated marks',
	description: 'Each instance has an independent gradient id.',
	args: { count: 3 },
})
