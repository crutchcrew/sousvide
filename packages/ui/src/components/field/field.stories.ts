import { defineStories } from '../../stories/define-stories'
import FieldExample from './field.example.astro'

const { meta, story } = defineStories(FieldExample)

export default meta

export const Fields = story({
	title: 'Fields',
	description:
		'Required markers, helper text, error and disabled states for inputs and text areas.',
	args: {
		fields: [
			{
				label: 'Username',
				labelProps: { for: 'field-username', required: true },
				input: { id: 'field-username', required: true, 'aria-describedby': 'field-username-note' },
				description: '3-30 lowercase letters, numbers, underscores or dots.',
				descriptionId: 'field-username-note',
			},
			{
				label: 'Username',
				labelProps: { for: 'field-error', required: true },
				input: {
					id: 'field-error',
					required: true,
					'aria-invalid': 'true',
					'aria-describedby': 'field-error-note',
					value: 'Alex!',
				},
				error: 'Use lowercase letters only.',
				errorId: 'field-error-note',
			},
			{
				label: 'Username',
				labelProps: { for: 'field-disabled' },
				input: { id: 'field-disabled', disabled: true, value: 'alex' },
			},
			{
				label: 'About you',
				labelProps: { for: 'field-area', required: true },
				textarea: { id: 'field-area', required: true, placeholder: 'What do you like to watch?' },
			},
			{
				label: 'About you',
				labelProps: { for: 'field-area-error' },
				textarea: { id: 'field-area-error', 'aria-invalid': 'true', value: 'Too long' },
				error: 'Keep it under 200 characters.',
			},
		],
	},
})

export const TranslatedMarker = story({
	title: 'Translated marker',
	description: '`requiredLabel` replaces the text of the required marker.',
	args: {
		fields: [
			{
				label: 'Benutzername',
				labelProps: { for: 'field-translated', required: true, requiredLabel: 'Pflichtfeld' },
				input: { id: 'field-translated', required: true },
			},
		],
	},
})

export const InputStates = story({
	title: 'Input states',
	description: 'Inputs show placeholder, disabled and read-only states.',
	args: {
		fields: [
			{
				label: 'Placeholder',
				labelProps: { for: 'placeholder' },
				input: { id: 'placeholder', placeholder: 'Search videos' },
			},
			{
				label: 'Disabled',
				labelProps: { for: 'disabled' },
				input: { id: 'disabled', disabled: true, value: 'Unavailable' },
			},
			{
				label: 'Read only',
				labelProps: { for: 'readonly' },
				input: { id: 'readonly', readonly: true, value: 'Alex Cook' },
			},
		],
	},
})

export const ErrorMessages = story({
	title: 'Error messages',
	description: 'Duplicate messages are displayed once.',
	args: {
		errors: [
			{ message: 'Use at least eight characters.' },
			{ message: 'Include a number.' },
			{ message: 'Include a number.' },
		],
	},
})
