import { defineStories } from '../../stories/define-stories'
import PageExample from './page.example.astro'

const { meta, story } = defineStories(PageExample)

export default meta

export const Narrow = story({
	title: 'Narrow',
	description: 'Page content shares its width, gutters and vertical rhythm.',
	args: { size: 'narrow' },
})

export const Default = story({
	title: 'Default',
	description: 'Page content shares its width, gutters and vertical rhythm.',
	args: { size: 'default' },
})

export const Wide = story({
	title: 'Wide',
	description: 'Page content shares its width, gutters and vertical rhythm.',
	args: { size: 'wide' },
})

export const Full = story({
	title: 'Full',
	description: 'Page content shares its width, gutters and vertical rhythm.',
	args: { size: 'full' },
})
