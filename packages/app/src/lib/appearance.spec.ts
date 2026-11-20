import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Window } from 'happy-dom'

import { applyColorScheme, saveColorScheme, SCHEME_COOKIE } from './appearance'

describe('client appearance', () => {
	const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
	const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
	let page = new Window()

	beforeEach(() => {
		page = new Window({ url: 'https://example.com/account' })
		Object.defineProperty(globalThis, 'document', { configurable: true, value: page.document })
		Object.defineProperty(globalThis, 'location', { configurable: true, value: page.location })
	})

	afterEach(() => {
		for (const [name, descriptor] of [
			['document', originalDocument],
			['location', originalLocation],
		] as const) {
			if (descriptor) {
				Object.defineProperty(globalThis, name, descriptor)
			} else {
				Reflect.deleteProperty(globalThis, name)
			}
		}
	})

	function themeColors() {
		return [...page.document.querySelectorAll('meta[name="theme-color"]')].map((meta) => ({
			content: meta.getAttribute('content'),
			media: meta.getAttribute('media'),
		}))
	}

	it('switches from system to explicit schemes and restores both system media queries', () => {
		applyColorScheme('system')
		expect(themeColors()).toEqual([
			{ content: '#ffffff', media: '(prefers-color-scheme: light)' },
			{ content: '#0b0b0b', media: '(prefers-color-scheme: dark)' },
		])
		applyColorScheme('dark')
		expect(themeColors()).toEqual([{ content: '#0b0b0b', media: null }])
		applyColorScheme('light')
		expect(themeColors()).toEqual([{ content: '#ffffff', media: null }])
		applyColorScheme('system')
		expect(themeColors()).toHaveLength(2)
		expect(page.document.documentElement.dataset.scheme).toBe('system')
	})

	it.each(['https:', 'http:'])('sets Secure only on %s', (protocol) => {
		page.location.href = `${protocol}//example.com/account`

		const cookie = mock((_value: string): void => {
			/* Capture the serialized cookie, including attributes hidden by the cookie getter. */
		})

		Object.defineProperty(page.document, 'cookie', { get: () => '', set: cookie })
		applyColorScheme('dark')
		expect(cookie.mock.calls[0]?.[0]).toContain(`${SCHEME_COOKIE}=dark; path=/;`)
		expect(cookie.mock.calls[0]?.[0].includes('; secure')).toBe(protocol === 'https:')
	})

	it.each([401, 403, 500])('rejects a failed save with status %s', async (status) => {
		const fetchMock = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status }))

		try {
			const result = await saveColorScheme('dark').then(
				() => 'saved',
				// oxlint-disable-next-line anti-slop/no-unknown-parameters -- rejected fetch promises can contain any value
				(error: unknown) => (error instanceof Error ? error.message : String(error)),
			)

			expect(result).toBe('Could not save your color scheme')
		} finally {
			fetchMock.mockRestore()
		}
	})

	it('accepts a successful save', async () => {
		const fetchMock = spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null))

		try {
			await saveColorScheme('light')
			expect(fetchMock).toHaveBeenCalledWith('/api/account/preferences', {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ colorScheme: 'light' }),
			})
		} finally {
			fetchMock.mockRestore()
		}
	})
})
