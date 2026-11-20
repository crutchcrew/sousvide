import { defineStories } from '../../stories/define-stories'
import TabsExample from './tabs.example.astro'

const { meta, story } = defineStories(TabsExample)

export default meta

const labels = ['Videos', 'Live', 'Shorts', 'Playlists', 'Community']

export const SegmentedSm = story({
	title: 'Segmented · sm',
	description: 'Small segmented link tabs with Videos selected.',
	args: {
		variant: 'segmented',
		size: 'sm',
		label: 'Subscription videos',
		labels: ['Videos', 'Live', 'Playlists'],
		selectedIndex: 0,
		target: 'segmented-sm-target',
		message: 'Videos is the current page.',
	},
})

export const SegmentedMd = story({
	title: 'Segmented · md',
	description: 'Medium segmented button tabs; arrow keys move and select.',
	args: {
		variant: 'segmented',
		size: 'md',
		label: 'Channel previews',
		labels: ['Videos', 'Live', 'Playlists'],
		buttonTabs: true,
	},
})

export const UnderlinePageLinks = story({
	title: 'Underline page links',
	description:
		'Link tabs have 48 px targets; arrow keys move focus and Enter follows the link. Hover or tab to one to see its states.',
	args: {
		variant: 'underline',
		label: 'Channel sections',
		labels,
		selectedIndex: 0,
		message: 'Videos is the current page.',
	},
})

export const UnderlineNoSelection = story({
	title: 'Underline without selection',
	description: 'With no tab selected, the first one is the tab stop.',
	args: { variant: 'underline', label: 'Unselected channel sections', labels },
})

export const UnderlineScrollingSelection = story({
	title: 'Underline scrolling selection',
	description:
		'The last tab starts selected in a narrow row and scrolls into view without moving the page.',
	args: {
		variant: 'underline',
		label: 'Scrolling channel sections',
		labels,
		selectedIndex: labels.length - 1,
		narrow: true,
	},
})

export const UnderlineButtonTabs = story({
	title: 'Underline button tabs',
	description:
		'Click, press arrow keys, Home or End. Disabled Community is skipped; the selected underline remains visible with the focus halo.',
	args: { variant: 'underline', label: 'Channel previews', labels, buttonTabs: true },
})
