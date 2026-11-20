import { defineStories } from '../../stories/define-stories'
import TextareaExample from './textarea.example.astro'

const { meta, story } = defineStories(TextareaExample)

export default meta

export const TextArea = story({
	title: 'Text area',
	description: 'The fields show placeholder, read-only, disabled and invalid states.',
	args: {
		textareas: [
			{ id: 'textarea-bio', label: 'About you', placeholder: 'What do you like to watch?' },
			{ value: 'Read only', readonly: true, 'aria-label': 'Read only text' },
			{ disabled: true, value: 'Unavailable', 'aria-label': 'Disabled text' },
			{ 'aria-invalid': 'true', 'aria-label': 'Invalid text', value: 'Invalid' },
		],
	},
})
