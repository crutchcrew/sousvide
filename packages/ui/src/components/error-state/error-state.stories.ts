import { defineStories } from '../../stories/define-stories'
import ErrorStateExample from './error-state.example.astro'

const { meta, story } = defineStories(ErrorStateExample)

export default meta

export const InlineError = story({
	title: 'Inline error',
	description: 'An inline alert explains the failure and offers a retry.',
	args: {
		title: 'Search unavailable',
		description: 'Try again in a moment.',
		role: 'alert',
		actions: [{ label: 'Try again', variant: 'secondary' }],
	},
})

export const StatusPage = story({
	title: 'Status page',
	description: 'A status code replaces the icon on a whole-page error.',
	args: {
		level: 1,
		code: 404,
		title: 'Page not found',
		description: 'This page has moved or no longer exists.',
		actions: [{ label: 'Go home', href: '#home' }],
	},
})
