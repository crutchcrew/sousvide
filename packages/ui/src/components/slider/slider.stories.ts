import { defineStories } from '../../stories/define-stories'
import SliderExample from './slider.example.astro'

const { meta, story } = defineStories(SliderExample)

export default meta

export const ContinuousFill = story({
	title: 'Continuous fill',
	description: 'A volume slider fills the track up to its thumb.',
	args: {},
})

export const SteppedDots = story({
	title: 'Stepped dots',
	description: 'A dot marks each stop; the header names the current one.',
	args: { withStops: true },
})

export const SteppedDotsStopTips = story({
	title: 'Stepped dots with stop tips',
	description: 'While a mouse hovers, the label of the nearest stop shows above it.',
	args: { withStops: true, stopTips: true },
})

export const HeaderWithoutIcon = story({
	title: 'Header without icon',
	description: 'Without an icon, the header uses the compact control type.',
	args: { withIcon: false },
})

export const Disabled = story({
	title: 'Disabled',
	description: 'A disabled slider fades and ignores input.',
	args: { disabled: true },
})
