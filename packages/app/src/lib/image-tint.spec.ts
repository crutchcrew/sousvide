import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Window } from 'happy-dom'

import { imageTint, tintCard } from './image-tint'

const TINT_WIDTH = 64

const TINT_HEIGHT = 36

type Context = Pick<CanvasRenderingContext2D, 'drawImage' | 'getImageData'>

/* These tests read pixels back through getImageData, so drawing needs no effect. */
function skipDraw(..._arguments: unknown[]): void {
	// Canvas drawing is not observed by these tests.
}

/* A getImageData result: the module only reads `data`, so the other ImageData members are left out. */
function pixelsOf(data: Uint8ClampedArray<ArrayBuffer>): ImageData {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: imageTint only reads `data` from the result.
	return { data } as ImageData
}

function blank(): ImageData {
	return pixelsOf(new Uint8ClampedArray(TINT_WIDTH * TINT_HEIGHT * 4))
}

function solid(red: number, green: number, blue: number): ImageData {
	const data = new Uint8ClampedArray(TINT_WIDTH * TINT_HEIGHT * 4)

	for (let i = 0; i < data.length; i += 4) {
		data.set([red, green, blue, 255], i)
	}

	return pixelsOf(data)
}

describe('image-tint', () => {
	const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
	let page = new Window()

	beforeEach(() => {
		page = new Window()
		Object.defineProperty(globalThis, 'document', { configurable: true, value: page.document })
	})

	afterEach(() => {
		if (originalDocument) {
			Object.defineProperty(globalThis, 'document', originalDocument)
		} else {
			Reflect.deleteProperty(globalThis, 'document')
		}
	})

	/* Builds an image whose natural size the browser would report once it has loaded. */
	function loadedImage(naturalWidth: number, naturalHeight: number, currentSrc = '/a.jpg') {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: happy-dom's element stands in for the browser's; imageTint reads only its natural size and source.
		const image: HTMLImageElement = page.document.createElement('img') as never
		Object.defineProperty(image, 'naturalWidth', { configurable: true, value: naturalWidth })
		Object.defineProperty(image, 'naturalHeight', { configurable: true, value: naturalHeight })
		Object.defineProperty(image, 'currentSrc', { configurable: true, value: currentSrc })

		return image
	}

	function card() {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: tintCard only touches the element's dataset and style, which happy-dom implements.
		const element: HTMLElement = page.document.createElement('article') as never

		return element
	}

	/* Makes every canvas hand out the given 2d context, as the browser would for a real canvas. */
	function stubContext(context: Context | null) {
		return spyOn(page.HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: imageTint only calls drawImage and getImageData on the context, so this partial fake covers every member the module reads; happy-dom's context type is not the DOM's.
			context as never,
		)
	}

	describe('imageTint', () => {
		describe('for an image without a natural size', () => {
			it('returns null before it draws anything', () => {
				const getContext = stubContext(null)

				expect(imageTint(loadedImage(0, 0))).toBeNull()
				expect(getContext).not.toHaveBeenCalled()
			})
		})

		describe('when the browser gives no 2d context', () => {
			it('returns null', () => {
				stubContext(null)

				expect(imageTint(loadedImage(1600, 900))).toBeNull()
			})
		})

		describe('when the canvas refuses to read its pixels', () => {
			it('returns null for a tainted cross-origin canvas', () => {
				stubContext({
					drawImage: mock(skipDraw),
					getImageData: () => {
						throw new DOMException('The canvas has been tainted', 'SecurityError')
					},
				})

				expect(imageTint(loadedImage(1600, 900))).toBeNull()
			})
		})

		describe('for a loaded image', () => {
			it('returns the most vivid colour of the pixels it reads back', () => {
				stubContext({ drawImage: mock(skipDraw), getImageData: () => solid(255, 128, 0) })

				expect(imageTint(loadedImage(1600, 900))).toBe('255 128 0')
			})

			it('draws the whole image scaled to cover the first stage, centred', () => {
				const drawImage = mock(skipDraw)
				stubContext({ drawImage, getImageData: blank })
				const image = loadedImage(800, 1200)

				imageTint(image)

				expect(drawImage.mock.calls[0]).toEqual([image, 0, -120, 256, 384])
			})

			it('passes no source rectangle, so a 960 px bitmap that reports a 458 px natural width is read whole', () => {
				const drawImage = mock(skipDraw)
				stubContext({ drawImage, getImageData: blank })
				const image = loadedImage(458, 258)

				imageTint(image)

				expect(drawImage.mock.calls[0]).toHaveLength(5)
				expect(drawImage.mock.calls[0]?.[0]).toBe(image)
			})

			it('halves the sample down to 64 by 36 in three draws', () => {
				const drawImage = mock(skipDraw)
				stubContext({ drawImage, getImageData: blank })

				imageTint(loadedImage(1280, 720))

				expect(drawImage).toHaveBeenCalledTimes(3)
			})
		})
	})

	describe('tintCard', () => {
		it('sets --tint and data-tint for a sampled color', () => {
			stubContext({ drawImage: mock(skipDraw), getImageData: () => solid(255, 128, 0) })
			const article = card()

			tintCard(article, loadedImage(1280, 720))

			expect([article.style.getPropertyValue('--tint'), 'tint' in article.dataset]).toEqual([
				'255 128 0',
				true,
			])
		})

		it('clears both for an image with no color, so the card keeps the neutral backdrop', () => {
			stubContext({ drawImage: mock(skipDraw), getImageData: () => solid(128, 128, 128) })
			const article = card()
			article.style.setProperty('--tint', '1 2 3')
			article.dataset.tint = ''

			tintCard(article, loadedImage(1280, 720))

			expect([article.style.getPropertyValue('--tint'), 'tint' in article.dataset]).toEqual([
				'',
				false,
			])
		})

		it('samples again when the image source changes', () => {
			const getImageData = mock(() => solid(255, 128, 0))
			stubContext({ drawImage: mock(skipDraw), getImageData })
			const article = card()
			tintCard(article, loadedImage(1280, 720, '/a.jpg'))
			getImageData.mockReturnValue(solid(0, 128, 255))

			tintCard(article, loadedImage(1280, 720, '/b.jpg'))

			expect(article.style.getPropertyValue('--tint')).toBe('0 128 255')
		})

		it('keeps the sample for an unchanged source', () => {
			const getImageData = mock(() => solid(255, 128, 0))
			stubContext({ drawImage: mock(skipDraw), getImageData })
			const article = card()
			tintCard(article, loadedImage(1280, 720))

			tintCard(article, loadedImage(1280, 720))

			expect(getImageData).toHaveBeenCalledTimes(1)
		})
	})
})
