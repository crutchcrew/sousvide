import { defineStories } from '../../stories/define-stories'
import InputExample from './input.example.astro'

const { meta, story } = defineStories(InputExample)

export default meta

export const States = story({
	title: 'States',
	description:
		'The 40 px field shows placeholder, read-only, disabled and invalid states. Hover and focus it to see the rest.',
	args: {
		inputs: [
			{ id: 'input-search', label: 'Search videos', placeholder: 'Search videos' },
			{ value: 'Read only', readonly: true, 'aria-label': 'Read only' },
			{ value: 'Unavailable', disabled: true, 'aria-label': 'Disabled' },
			{ 'aria-invalid': 'true', 'aria-label': 'Invalid input', value: 'Invalid' },
		],
	},
})

export const Password = story({
	title: 'Password',
	description:
		'A password input gets its own show / hide button inside the right edge. Each field toggles on its own, and `showLabel` and `hideLabel` rename the button ("Show repeat password"). The button is disabled with a disabled field and follows the invalid state.',
	args: {
		inputs: [
			{ id: 'input-password', label: 'Password', type: 'password', value: 'correct horse' },
			{
				id: 'input-password-empty',
				label: 'Repeat password',
				type: 'password',
				showLabel: 'Show repeat password',
				hideLabel: 'Hide repeat password',
				placeholder: 'Repeat password',
			},
			{
				'aria-label': 'Disabled password',
				type: 'password',
				disabled: true,
				value: 'unavailable',
			},
			{
				'aria-label': 'Invalid password',
				type: 'password',
				'aria-invalid': 'true',
				value: 'short',
			},
		],
	},
})
