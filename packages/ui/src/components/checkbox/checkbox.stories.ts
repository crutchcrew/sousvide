import { defineStories } from '../../stories/define-stories'
import CheckboxExample from './checkbox.example.astro'

const { meta, story } = defineStories(CheckboxExample)

export default meta

export const Checkbox = story({
	title: 'Checkbox',
	description:
		'Unchecked, checked and indeterminate boxes, enabled and disabled. Hover, press and focus the enabled ones to see each state.',
	args: {},
})
