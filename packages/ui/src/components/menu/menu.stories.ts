import { defineStories } from '../../stories/define-stories'
import MenuExample from './menu.example.astro'

const { meta, story } = defineStories(MenuExample)

export default meta

export const InteractiveMenu = story({
	title: 'Interactive menu',
	description:
		'Use the mouse or arrow keys to navigate checkbox, radio, submenu, disabled and destructive items.',
	args: { label: 'Example actions' },
})

export const BottomSheet = story({
	title: 'Bottom sheet',
	description:
		'The phone presentation: a full-width sheet pinned to the bottom with 44px rows, closed by the scrim, Escape, choosing an item or a swipe down on the handle.',
	args: { label: 'Example actions', layout: 'sheet' },
})
