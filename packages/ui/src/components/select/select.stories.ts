import { defineStories } from '../../stories/define-stories'
import SelectExample from './select.example.astro'

const { meta, story } = defineStories(SelectExample)

export default meta

export const States = story({
	title: 'States',
	description: 'The native 40 px select shows enabled, disabled and invalid states.',
	args: {
		selects: [
			{ 'aria-label': 'Quality', options: ['Auto', '1080p', '720p'] },
			{ disabled: true, 'aria-label': 'Disabled quality', options: ['Auto'] },
			{ 'aria-invalid': 'true', 'aria-label': 'Invalid quality', options: ['Select a quality'] },
		],
	},
})
