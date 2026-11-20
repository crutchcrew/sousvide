import { defineStories } from '../../stories/define-stories'
import FileUploadExample from './file-upload.example.astro'

const { meta, story } = defineStories(FileUploadExample)

export default meta

export const MultipleFiles = story({
	title: 'Multiple files',
	description: 'Select or drop files, then remove them from the list.',
	args: { multiple: true },
})

export const SingleFile = story({
	title: 'Single file',
	description: 'One JSON file, up to 1 MB; selecting again replaces it.',
	args: { multiple: false },
})

export const Disabled = story({
	title: 'Disabled',
	description: 'The disabled drop zone cannot select or accept files.',
	args: { disabled: true },
})
