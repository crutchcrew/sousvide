import { afterEach, beforeEach, describe, expect, it } from 'bun:test'

import { Window } from 'happy-dom'

import { followTitle } from './watch-title.client'

const GLOBALS = ['document', 'navigator', 'MediaMetadata'] as const

const VOTED = 'What the stream is about'

const ORIGINAL = 'YOU WON’T BELIEVE THIS'

const RENAMED = 'PART TWO!!!'

/** Stands in for the browser's class, which happy-dom lacks. */
class FakeMediaMetadata {
	public readonly title: string

	public constructor({ title }: { title: string }) {
		this.title = title
	}
}

interface FakeMediaSession {
	metadata: FakeMediaMetadata | null
}

/** Renders the watch page's title as the server does and starts the script on it. */
function open(title: string, original: string | null) {
	document.title = `${title} · sousvide`

	const heading = document.createElement('h1')
	heading.textContent = title
	document.body.append(heading)

	const toggle = document.createElement('button')

	if (original !== null) {
		toggle.dataset.originalTitle = original
		toggle.ariaPressed = 'false'
		document.body.append(toggle)
	}

	return { rename: followTitle(heading), toggle }
}

function everywhere(title: string) {
	return { heading: title, tab: `${title} · sousvide`, media: title }
}

describe('followTitle', () => {
	const originals = GLOBALS.map(
		(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
	)

	const mediaSession: FakeMediaSession = { metadata: null }

	/** The title in each place that shows it. */
	function shown() {
		return {
			heading: document.querySelector('h1')?.textContent,
			tab: document.title,
			media: mediaSession.metadata?.title,
		}
	}

	beforeEach(() => {
		mediaSession.metadata = null

		const values = {
			document: new Window().document,
			navigator: { mediaSession },
			MediaMetadata: FakeMediaMetadata,
		}

		for (const name of GLOBALS) {
			Object.defineProperty(globalThis, name, { configurable: true, value: values[name] })
		}
	})

	afterEach(() => {
		for (const [name, descriptor] of originals) {
			if (descriptor) {
				Object.defineProperty(globalThis, name, descriptor)
			} else {
				Reflect.deleteProperty(globalThis, name)
			}
		}
	})

	it('switches every place to the original title and back', () => {
		const { toggle } = open(VOTED, ORIGINAL)
		expect(shown()).toEqual(everywhere(VOTED))

		toggle.click()
		expect(toggle.ariaPressed).toBe('true')
		expect(shown()).toEqual(everywhere(ORIGINAL))

		toggle.click()
		expect(toggle.ariaPressed).toBe('false')
		expect(shown()).toEqual(everywhere(VOTED))
	})

	it('keeps the voted title through a rename, then switches to the new original', () => {
		const { rename, toggle } = open(VOTED, ORIGINAL)

		rename(RENAMED)
		expect(shown()).toEqual(everywhere(VOTED))

		toggle.click()
		expect(shown()).toEqual(everywhere(RENAMED))
	})

	it('shows a rename at once while the original title is selected', () => {
		const { rename, toggle } = open(VOTED, ORIGINAL)
		toggle.click()

		rename(RENAMED)
		expect(shown()).toEqual(everywhere(RENAMED))

		toggle.click()
		expect(shown()).toEqual(everywhere(VOTED))
	})

	it('shows a rename at once on a video without a voted title', () => {
		const { rename } = open(ORIGINAL, null)

		rename(RENAMED)
		expect(shown()).toEqual(everywhere(RENAMED))
	})
})
