/*
 * What script adds to the import step, whose form works without it: the importer (an island of its
 * own) reports its progress in `import:progress` events. The step can't be left while a file is
 * being saved, so every button and the Back link go dead for that time, and once an import has
 * finished the form says so, which is what makes Continue count the step as saved.
 */

import * as v from 'valibot'

const progress = v.object({ busy: v.boolean(), finished: v.boolean() })

let controller: AbortController | null = null

function setLocked(form: HTMLFormElement, locked: boolean): void {
	for (const button of form.querySelectorAll('button')) {
		button.disabled = locked
	}

	for (const link of form.querySelectorAll('[data-welcome-back]')) {
		link.toggleAttribute('inert', locked)
		link.toggleAttribute('data-locked', locked)
	}
}

function bindImportStep(): void {
	const form = document.querySelector('form[data-welcome-form]')
	const imported = document.querySelector('input[data-import-finished]')

	if (!(form instanceof HTMLFormElement) || !(imported instanceof HTMLInputElement)) {
		return
	}

	controller = new AbortController()

	globalThis.addEventListener(
		'import:progress',
		(event) => {
			const detail = event instanceof CustomEvent ? v.safeParse(progress, event.detail) : null

			if (detail?.success === true) {
				setLocked(form, detail.output.busy)

				if (detail.output.finished) {
					imported.value = 'true'
				}
			}
		},
		{ signal: controller.signal },
	)
}

document.addEventListener('astro:page-load', () => {
	controller?.abort()
	bindImportStep()
})

document.addEventListener('astro:before-swap', () => {
	controller?.abort()
})
