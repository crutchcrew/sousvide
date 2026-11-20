/*
 * Buttons marked `[data-list-action]` in the Hidden content and Recommendations lists send their
 * `data-method` request to `data-url`, which names the entry in its path. A row button then removes
 * its `[data-row]`; a button outside a row reloads the page so the empty state renders. "Unhide
 * all" is a plain form that posts to the settings page.
 */

// oxlint-disable-next-line eslint/no-implicit-globals
async function runAction(button: HTMLButtonElement): Promise<void> {
	button.disabled = true

	try {
		const response = await fetch(button.dataset.url ?? '', {
			method: button.dataset.method ?? 'DELETE',
		})

		if (!response.ok) {
			button.disabled = false

			return
		}
	} catch {
		button.disabled = false

		return
	}

	const row = button.closest('[data-row]')

	if (!row) {
		globalThis.location.reload()

		return
	}

	const section = row.closest('section')
	row.remove()

	if (section?.querySelector('[data-row]') === null) {
		globalThis.location.reload()
	}
}

document.addEventListener('click', (event) => {
	const button =
		event.target instanceof Element
			? event.target.closest<HTMLButtonElement>('[data-list-action]')
			: null

	if (button) {
		// oxlint-disable-next-line eslint/no-void
		void runAction(button)
	}
})
