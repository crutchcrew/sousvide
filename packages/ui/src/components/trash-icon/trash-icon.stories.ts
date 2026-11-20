import { defineStories } from '../../stories/define-stories'
import TrashIconExample from './trash-icon.example.astro'

const { meta, story } = defineStories(TrashIconExample)

export default meta

export const Sizes = story({
	title: 'Sizes',
	description:
		"The boards' plain trash can, without lucide's inner lines, at 16, 18, 24 and 32 px. It takes the lucide icon props.",
	args: { sizes: [16, 18, 24, 32] },
})
