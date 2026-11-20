import { defineStories } from '../../stories/define-stories'
import ToastExample from './toast.example.astro'

const { meta, story } = defineStories(ToastExample)

export default meta

export const ToastAndToaster = story({
	title: 'Toast and toaster',
	description:
		'The 52 px kit examples show action, text-only and long-text toasts, plus a link action; hover, press or tab to inspect the ghost action states. Queue dismissal pauses on hover or focus, and returning false keeps a retry toast.',
	args: { queue: true },
})
