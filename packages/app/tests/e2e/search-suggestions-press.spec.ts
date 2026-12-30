import { devices, expect, type Page, test } from '@playwright/test'

import { expectAsked, openField, options, stubServer, suggest } from './setup/search-suggestions'

/**
 * Types "cat", then "cats", whose first answer waits for `answerLate`. Until then the list keeps the
 * two suggestions for "cat" that still fit.
 */
async function openNarrowedList(page: Page, path?: string) {
	const late = Promise.withResolvers<undefined>()

	const asked = await stubServer(page, async (route, query) => {
		if (query === 'cat') {
			await route.fulfill({
				json: { query, suggestions: ['cats videos', 'cats music', 'cat live'] },
			})

			return
		}

		if (asked.length === 2) {
			await late.promise
		}

		// The page may have cancelled the request by now.
		await suggest(route, query).catch(() => null)
	})

	const field = await openField(page, path)

	await field.pressSequentially('cat')
	await expect(options(page)).toHaveCount(3)
	await field.pressSequentially('s')
	await expect(options(page)).toHaveText(['cats videos', 'cats music'])
	await expect.poll(() => asked).toEqual(['cat', 'cats'])

	return {
		asked,
		field,
		answerLate: () => {
			late.resolve()
		},
	}
}

test.describe('search suggestions while an answer is on its way', () => {
	for (const { by, pick } of [
		{
			by: 'the arrow keys',
			pick: async (page: Page, answerLate: () => Promise<void>) => {
				const field = page.getByRole('combobox', { name: 'Search' })

				await field.press('ArrowDown')
				await field.press('ArrowDown')
				await answerLate()
				await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true')
				await field.press('Enter')
			},
		},
		{
			by: 'the mouse',
			pick: async (page: Page, answerLate: () => Promise<void>) => {
				await options(page).nth(1).hover()
				await page.mouse.down()
				await answerLate()
				await page.mouse.up()
			},
		},
	]) {
		test(`keep the option picked with ${by} when an answer comes late`, async ({ page }) => {
			const { asked, answerLate } = await openNarrowedList(page)

			await pick(page, async () => {
				answerLate()
				await expectAsked(page, asked, ['cat', 'cats'])
			})
			await expect(page).toHaveURL(/\/search\?q=cats\+music$/u)
		})
	}

	test('are replaced by a late answer after a press beside the options', async ({ page }) => {
		const { asked, answerLate } = await openNarrowedList(page)
		const list = page.getByRole('listbox', { name: 'Search suggestions' })

		// The padding around the options.
		await list.hover({ position: { x: 3, y: 3 } })
		await page.mouse.down()
		answerLate()
		await expect(options(page)).toHaveText(['cats videos', 'cats music', 'cats live'])
		await page.mouse.up()
		expect(asked).toEqual(['cat', 'cats'])
	})

	test('are asked for again when a touch turns into a scroll', async ({ browser, baseURL }) => {
		const { defaultBrowserType: _browser, ...phone } = devices['Pixel 7']
		const context = await browser.newContext({ ...phone, baseURL })
		const page = await context.newPage()
		const { asked, field } = await openNarrowedList(page, '/search')
		const finger = await context.newCDPSession(page)

		async function scrollFromOption() {
			const box = await options(page).first().boundingBox()
			const x = (box?.x ?? 0) + 20
			const y = (box?.y ?? 0) + 10

			await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })

			for (const step of [20, 40, 60]) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- one finger moves step by step
				await finger.send('Input.dispatchTouchEvent', {
					type: 'touchMove',
					touchPoints: [{ x, y: y + step }],
				})
			}

			await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
		}

		await scrollFromOption()
		await expect(options(page)).toHaveText(['cats videos', 'cats music', 'cats live'])
		expect(asked).toEqual(['cat', 'cats', 'cats'])

		// With no answer on its way there is nothing to ask again, and the picked option stays.
		await field.press('ArrowDown')
		await scrollFromOption()
		await expectAsked(page, asked, ['cat', 'cats', 'cats'])
		await expect(options(page).first()).toHaveAttribute('aria-selected', 'true')
		await context.close()
	})
})
