import { describe, expect, it } from 'bun:test'

import { chooseFullscreen } from './fullscreen'

describe('chooseFullscreen', () => {
	it('uses in-page fullscreen without the Fullscreen API', () => {
		expect(
			chooseFullscreen({ fullscreenEnabled: false, nativeSupported: false, standalone: false }),
		).toEqual({ kind: 'in-page', row: null })
	})

	it('offers no row when the video cannot go native', () => {
		expect(
			chooseFullscreen({ fullscreenEnabled: false, nativeSupported: false, standalone: true }),
		).toEqual({ kind: 'in-page', row: null })
	})

	it('uses native fullscreen in a Safari tab without the Fullscreen API', () => {
		expect(
			chooseFullscreen({ fullscreenEnabled: false, nativeSupported: true, standalone: false }),
		).toMatchObject({ kind: 'native' })
	})

	it('uses in-page fullscreen in a standalone web app', () => {
		expect(
			chooseFullscreen({ fullscreenEnabled: false, nativeSupported: true, standalone: true }),
		).toEqual({ kind: 'in-page', row: 'native' })
	})

	it('offers in-page fullscreen as a row when native is the default', () => {
		expect(
			chooseFullscreen({ fullscreenEnabled: false, nativeSupported: true, standalone: false }),
		).toEqual({ kind: 'native', row: 'in-page' })
	})

	it('uses the Fullscreen API where it exists', () => {
		expect(
			chooseFullscreen({ fullscreenEnabled: true, nativeSupported: true, standalone: false }),
		).toEqual({ kind: 'api', row: null })
	})
})
