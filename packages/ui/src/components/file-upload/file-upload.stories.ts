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

export const Translated = story({
	title: 'Translated',
	description:
		'`title`, `meta` and `strings` replace the English text, and `locale` formats the sizes. `{name}` and `{size}` stand for the file name and the size.',
	args: {
		multiple: false,
		locale: 'de',
		title: 'Datei hierher ziehen oder klicken',
		meta: 'JSON-Datei',
		status: 'Ausgewählte Dateien: {count}',
		strings: {
			dropzone: 'Datei hierher ziehen oder klicken. Zum Auswählen drücken',
			drop: 'Datei hier ablegen',
			maxSize: 'Höchstens {size}',
			tooLarge: 'Dateien über {size} wurden nicht hinzugefügt',
			replace: '{name}. Zum Ersetzen Datei ablegen oder drücken',
			remove: '{name} entfernen',
			selected: 'Ausgewählte Dateien',
		},
	},
})
