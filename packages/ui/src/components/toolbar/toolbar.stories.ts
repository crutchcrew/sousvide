import { defineStories } from '../../stories/define-stories'
import ToolbarExample from './toolbar.example.astro'

const { meta, story } = defineStories(ToolbarExample)

export default meta

export const WrappingControls = story({
	title: 'Wrapping controls',
	description: 'At 375 px, controls wrap and stay reachable.',
	args: { share: true, quality: true },
})
