import { defineStories } from '../../stories/define-stories'
import ProgressExample from './progress.example.astro'

const { meta, story } = defineStories(ProgressExample)

export default meta

export const Determinate = story({
	title: 'Determinate',
	description: 'The bar shows 64% with an import label.',
	args: { value: 0.64, label: 'Importing subscriptions' },
})

export const FetchingChannels = story({
	title: 'Fetching channels',
	description: 'The label shows the channel count alongside the completed percentage.',
	args: { value: 84 / 206, label: 'Fetching channels: 84 of 206' },
})

export const WithoutLabel = story({
	title: 'Without label',
	description:
		'An empty label hides the label row; `aria-label` names the bar ("Progress" by default).',
	args: { value: 0.64, label: '', 'aria-label': 'Importing subscriptions' },
})

export const Indeterminate = story({
	title: 'Indeterminate',
	description: 'A null value pulses while progress is unknown.',
	args: { value: null, label: 'Preparing your feed…' },
})

export const Translated = story({
	title: 'Translated',
	description: '`locale` formats the percentage ("64 %").',
	args: { value: 0.64, label: 'Abos werden importiert', locale: 'de' },
})
