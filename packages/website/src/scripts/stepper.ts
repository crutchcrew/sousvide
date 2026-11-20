/*
 * The stepper card: its two tabs, and the highlight that walks the visible tab's steps.
 *
 * A tab click shows its panel and the copy button that belongs to it (`data-stepper-for`); the
 * `Tabs` keyboard handler clicks the tab it moves to, so arrows switch tabs too.
 *
 * The highlight lights up the active step's node and title, advancing every 2.4 s through the
 * steps once, then it clears. It pauses while the reader hovers or focuses the card, stops for good
 * when the reader switches tabs, and does not run at all under reduced motion.
 */
const STEP_MS = 2400

function selectTab(card: HTMLElement, id: string): void {
	for (const tab of card.querySelectorAll<HTMLElement>('[data-stepper-tab]')) {
		tab.setAttribute('aria-selected', String(tab.dataset.stepperTab === id))
	}

	for (const panel of card.querySelectorAll<HTMLElement>('[data-stepper-panel]')) {
		panel.hidden = panel.dataset.stepperPanel !== id
	}

	for (const part of card.querySelectorAll<HTMLElement>('[data-stepper-for]')) {
		part.hidden = part.dataset.stepperFor !== id
	}
}

function clearHighlight(card: HTMLElement): void {
	for (const step of card.querySelectorAll('.step')) {
		step.removeAttribute('aria-current')
	}
}

function startHighlight(card: HTMLElement): () => void {
	const panel = card.querySelector<HTMLElement>('[data-stepper-panel]:not([hidden])')
	const steps = panel ? [...panel.querySelectorAll<HTMLElement>('.step')] : []
	const state = { index: 0 }

	function show() {
		for (const [index, step] of steps.entries()) {
			if (index === state.index) {
				step.setAttribute('aria-current', 'step')
			} else {
				step.removeAttribute('aria-current')
			}
		}
	}

	function stop() {
		clearInterval(timer)
		clearHighlight(card)
	}

	const timer = setInterval(() => {
		// Checked at each tick rather than tracked by events: the pointer leaving while a control
		// inside still has focus must not resume it.
		if (card.matches(':hover, :focus-within')) {
			return
		}

		state.index += 1

		if (state.index >= steps.length) {
			stop()

			return
		}

		show()
	}, STEP_MS)

	show()

	return stop
}

export function initStepper(): void {
	const card = document.querySelector<HTMLElement>('[data-stepper]')

	if (!card) {
		return
	}

	const animate = !matchMedia('(prefers-reduced-motion: reduce)').matches
	let stop = animate ? startHighlight(card) : undefined

	card.addEventListener('click', (event) => {
		const tab =
			event.target instanceof Element
				? event.target.closest<HTMLElement>('[data-stepper-tab]')
				: null

		const id = tab?.dataset.stepperTab

		if (id === undefined || tab?.getAttribute('aria-selected') === 'true') {
			return
		}

		stop?.()
		stop = undefined
		selectTab(card, id)
	})
}
