import { defineStories } from '../../stories/define-stories'
import SkeletonExample from './skeleton.example.astro'

const { meta, story } = defineStories(SkeletonExample)

export default meta

export const Block = story({
	title: 'Block',
	description:
		"A two-second pulse that stays still with reduced motion. Class sets the block's size and shape; loading is announced by its region.",
	args: { class: 'h-3 w-80 max-w-full rounded-full', loadingLabel: 'Loading content' },
})

export const Thumbnail = story({
	title: 'Thumbnail',
	description: 'A 16:9 block stands in for a cover while it loads.',
	args: { class: 'aspect-video w-80 max-w-full rounded-xl' },
})
