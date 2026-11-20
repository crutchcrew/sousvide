import { defineStories } from '../../stories/define-stories'
import ChipExample from './chip.example.astro'

const { meta, story } = defineStories(ChipExample)

export default meta

export const Filters = story({
	title: 'Filters',
	description:
		'32 px filter links with an 8 px radius; the selected one is the current page. Hover, press and focus them to see each state.',
	args: {
		filters: [
			{ label: 'All', href: '#chip-link-target', selected: true },
			{ label: 'Videos', href: '#chip-link-target' },
			{ label: 'Channels', href: '#chip-link-target' },
		],
	},
})

export const ScrollingFilters = story({
	title: 'Scrolling filters',
	description: '6 px padding keeps shadows and focus halos inside the scroller.',
	args: {
		filters: [
			{ label: 'All', href: '#chip-link-target', selected: true },
			{ label: 'Videos', href: '#chip-link-target' },
			{ label: 'Channels', href: '#chip-link-target' },
			{ label: 'Shorts', href: '#chip-link-target' },
			{ label: 'Playlists', href: '#chip-link-target' },
			{ label: 'Live', href: '#chip-link-target' },
		],
	},
})
