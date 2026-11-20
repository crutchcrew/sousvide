import { defineStories } from '../../stories/define-stories'
import ToggleGroupExample from './toggle-group.example.astro'

const { meta, story } = defineStories(ToggleGroupExample)

export default meta

export const Fill = story({
	title: 'Fill',
	description:
		'The choices fill the row, with one selected and one disabled. Arrow keys move the selection; Submit reads it from the form.',
	args: { variant: 'fill' },
})

export const Compact = story({
	title: 'Compact',
	description: 'Compact choices keep their content width.',
	args: { variant: 'compact' },
})

export const Icons = story({
	title: 'Icons',
	description: 'Square icon choices; each item carries an aria-label.',
	args: { variant: 'icons' },
})
