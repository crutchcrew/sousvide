/*
 * What script adds to the avatar step, whose form works without it: "Choose a photo" opens the file
 * picker, a picked or dropped file shows at once as a local preview, and a file dropped anywhere on
 * the page is taken as the picture.
 */

import { avatarFileProblem } from '#/lib/welcome-steps'

const PREVIEW_IMAGE_CLASS = 'absolute inset-0 z-10 size-full rounded-full object-cover'

let controller: AbortController | null = null

function find<Element extends HTMLElement>(
	root: ParentNode,
	selector: string,
	kind: new () => Element,
): Element | null {
	const element = root.querySelector(selector)

	return element instanceof kind ? element : null
}

function hasFiles(event: DragEvent): boolean {
	return event.dataTransfer?.types.includes('Files') === true
}

interface Picker {
	input: HTMLInputElement
	/** Shows a problem with a file, or hides the notice for null. */
	problem: (text: string | null) => void
	/** Shows a file as the picture's preview and says it isn't saved yet. */
	use: (file: File | undefined) => void
	release: () => void
}

/* The picker, the preview and the notices around them. */
function bindPicker(root: HTMLElement, input: HTMLInputElement, signal: AbortSignal): Picker {
	const problemBox = find(root, '[data-avatar-problem]', HTMLElement)
	const problemText = find(root, '[data-avatar-problem-text]', HTMLElement)
	const unsaved = find(root, '[data-avatar-unsaved]', HTMLElement)
	const avatar = find(root, '[data-avatar-preview] [data-slot="avatar"]', HTMLElement)
	let previewUrl: string | null = null

	function problem(text: string | null): void {
		if (problemBox !== null && problemText !== null) {
			problemBox.hidden = text === null
			problemText.textContent = text ?? ''
		}
	}

	function preview(url: string): void {
		const image = avatar?.querySelector('img') ?? null

		if (image !== null) {
			image.src = url

			return
		}

		const created = document.createElement('img')
		created.alt = ''
		created.decoding = 'async'
		created.className = PREVIEW_IMAGE_CLASS
		created.src = url
		avatar?.append(created)
	}

	function release(): void {
		if (previewUrl !== null) {
			URL.revokeObjectURL(previewUrl)
			previewUrl = null
		}
	}

	function use(file: File | undefined): void {
		if (file === undefined) {
			return
		}

		const found = avatarFileProblem(file)
		problem(found)

		if (found !== null) {
			input.value = ''

			return
		}

		release()
		previewUrl = URL.createObjectURL(file)
		preview(previewUrl)

		if (unsaved !== null) {
			unsaved.hidden = false
		}
	}

	for (const button of root.querySelectorAll('[data-avatar-choose]')) {
		button.addEventListener(
			'click',
			() => {
				input.click()
			},
			{ signal },
		)
	}

	input.addEventListener(
		'change',
		() => {
			use(input.files?.[0])
		},
		{ signal },
	)

	return { input, problem, use, release }
}

/* A file dropped anywhere on the page is taken as the picture, with a veil while one is dragged over. */
function bindDrop(root: HTMLElement, picker: Picker, signal: AbortSignal): void {
	const veil = find(root, '[data-avatar-veil]', HTMLElement)
	let depth = 0

	function setVeil(visible: boolean): void {
		veil?.toggleAttribute('data-visible', visible)
	}

	document.addEventListener(
		'dragenter',
		(event) => {
			if (hasFiles(event)) {
				depth += 1
				setVeil(true)
			}
		},
		{ signal },
	)

	document.addEventListener(
		'dragleave',
		(event) => {
			if (hasFiles(event)) {
				depth = Math.max(0, depth - 1)
				setVeil(depth > 0)
			}
		},
		{ signal },
	)

	// A drop must be allowed on dragover too, or the browser opens the file in place of the page.
	document.addEventListener(
		'dragover',
		(event) => {
			if (hasFiles(event)) {
				event.preventDefault()
			}
		},
		{ signal },
	)

	document.addEventListener(
		'drop',
		(event) => {
			event.preventDefault()
			depth = 0
			setVeil(false)

			const files = [...(event.dataTransfer?.files ?? [])]
			const first = files.at(0)

			if (first !== undefined) {
				const transfer = new DataTransfer()
				transfer.items.add(first)
				picker.input.files = transfer.files
				picker.use(first)
			}

			if (files.length > 1) {
				picker.problem('Only the first file is used.')
			}
		},
		{ signal },
	)

	// Escape hides the veil without ending the drag.
	document.addEventListener(
		'keydown',
		(event) => {
			if (event.key === 'Escape') {
				setVeil(false)
			}
		},
		{ signal },
	)
}

function bindAvatarStep(): void {
	const root = document.querySelector('[data-welcome-avatar]')

	if (!(root instanceof HTMLElement)) {
		return
	}

	const input = find(root, 'input[data-avatar-file]', HTMLInputElement)

	if (input === null) {
		return
	}

	controller = new AbortController()
	const { signal } = controller

	// Elements that do nothing without script stay hidden until it runs.
	for (const element of root.querySelectorAll('[data-js-only]')) {
		element.removeAttribute('hidden')
	}

	const picker = bindPicker(root, input, signal)
	bindDrop(root, picker, signal)

	// The local preview's URL holds the picture in memory until it is let go.
	document.addEventListener(
		'astro:before-swap',
		() => {
			picker.release()
		},
		{ signal, once: true },
	)
}

document.addEventListener('astro:page-load', () => {
	controller?.abort()
	bindAvatarStep()
})

document.addEventListener('astro:before-swap', () => {
	controller?.abort()
})
