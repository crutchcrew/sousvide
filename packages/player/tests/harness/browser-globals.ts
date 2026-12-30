import { Window } from 'happy-dom'

type BrowserGlobals = Record<
	string,
	| Window
	| Window[
			| 'document'
			| 'navigator'
			| 'location'
			| 'Event'
			| 'EventTarget'
			| 'VTTCue'
			| 'MouseEvent'
			| 'PointerEvent'
			| 'addEventListener'
			| 'dispatchEvent']
>

interface BrowserGlobalsInstallation {
	page: Window
	browserGlobals: BrowserGlobals
	restore: () => Promise<void>
}

export function installBrowserGlobals(
	extra?: (page: Window) => BrowserGlobals,
): BrowserGlobalsInstallation {
	const page = new Window({ url: 'http://localhost' })

	const browserGlobals = extra?.(page) ?? {
		window: page,
		self: page,
		document: page.document,
		navigator: page.navigator,
		location: page.location,
	}

	const originalGlobals = Object.keys(browserGlobals).map(
		(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
	)

	for (const [name, value] of Object.entries(browserGlobals)) {
		Object.defineProperty(globalThis, name, { configurable: true, value })
	}

	async function restore(): Promise<void> {
		for (const [name, descriptor] of originalGlobals) {
			if (descriptor) {
				Object.defineProperty(globalThis, name, descriptor)
			} else {
				Reflect.deleteProperty(globalThis, name)
			}
		}

		await page.happyDOM.close()
	}

	return { page, browserGlobals, restore }
}
