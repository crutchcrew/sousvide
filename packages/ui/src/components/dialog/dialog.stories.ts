import { defineStories } from '../../stories/define-stories'
import DialogExample from './dialog.example.astro'

const { meta, story } = defineStories(DialogExample)

export default meta

export const Destructive = story({
	title: 'Destructive',
	description:
		'The confirmation asks whether to delete a playlist in a 400 px panel. Escape or a backdrop click closes the modal and returns focus.',
	args: {},
})

export const Primary = story({
	title: 'Primary',
	description: 'A primary confirmation pairs with a secondary cancel action.',
	args: { destructive: false },
})

export const ConfirmOnly = story({
	title: 'Confirm only',
	description: 'An empty cancel label omits the safe action.',
	args: { cancel: '' },
})

export const Large = story({
	title: 'Large',
	description: 'The 512 px panel, for dialogs that hold a list or a form.',
	args: { size: 'lg' },
})
