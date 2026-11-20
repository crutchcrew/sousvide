import { defineStories } from '../../stories/define-stories'
import ButtonGroupExample from './button-group.example.astro'

const { meta, story } = defineStories(ButtonGroupExample)

export default meta

export const Default = story({
	title: 'Default',
	description: 'Two buttons joined into one pill.',
	args: { variant: 'primary' },
})

export const Secondary = story({
	title: 'Secondary',
	description: 'Secondary buttons joined into one pill.',
	args: { variant: 'secondary' },
})

export const Rating = story({
	title: 'Rating',
	description:
		'Without counts, with likes, and with likes and dislikes. Press a side to rate; press it again to clear.',
	args: { variant: 'secondary', rating: true },
})
