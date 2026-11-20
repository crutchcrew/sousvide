import { defineStories } from '../../stories/define-stories'
import EmptyStateExample from './empty-state.example.astro'

const { meta, story } = defineStories(EmptyStateExample)

export default meta

export const Default = story({
	title: 'Default',
	description: 'An empty subscriptions view offers import and channel discovery actions.',
	args: {
		title: 'No subscriptions yet',
		description: 'Follow a channel to see its videos here.',
		icon: true,
		actions: [{ variant: 'secondary', label: 'Import subscriptions' }, { label: 'Find channels' }],
	},
})

export const OutlineAction = story({
	title: 'Outline action',
	description: 'An empty history view offers an outline action to browse home.',
	args: {
		title: 'No history yet',
		description: 'Videos you watch show up here.',
		icon: true,
		actions: [{ variant: 'outline', label: 'Browse home' }],
	},
})

export const WholePage = story({
	title: 'Whole page',
	description: 'A whole-page empty state uses a level-one heading.',
	args: { title: 'Nothing here yet', level: 1 },
})
