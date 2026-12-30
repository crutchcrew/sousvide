import { expect, type Locator, type Page, type Route } from '@playwright/test'

const ENDPOINT = /\/api\/search\/suggestions\?/u

/** The site search for what was picked or typed, answered here so that nothing asks YouTube. */
const RESULTS = /\/search\?q=/u

type Answer = (route: Route, query: string) => Promise<void>

export async function suggest(route: Route, query: string): Promise<void> {
	await route.fulfill({
		json: { query, suggestions: [`${query} videos`, `${query} music`, `${query} live`] },
	})
}

/** Answers the page's suggestion requests with `answer`, and returns the queries it asked for. */
export async function stubServer(page: Page, answer: Answer = suggest): Promise<string[]> {
	const asked: string[] = []

	await page.route(ENDPOINT, async (route) => {
		const query = new URL(route.request().url()).searchParams.get('q') ?? ''
		asked.push(query)
		await answer(route, query)
	})
	await page.route(RESULTS, async (route) => {
		await route.fulfill({
			contentType: 'text/html',
			body: '<!doctype html><title>Results</title><h1>Results</h1>',
		})
	})

	return asked
}

/** Opens a page with a search field once its script took the field over. */
export async function openField(page: Page, path = '/'): Promise<Locator> {
	await page.goto(path)

	const field = page.getByRole('combobox', { name: 'Search' })
	await expect(field).toBeVisible()

	return field
}

export function options(page: Page): Locator {
	return page.getByRole('listbox', { name: 'Search suggestions' }).getByRole('option')
}

/** Waits longer than typing has to pause for a request, and checks which queries were asked for by then. */
export async function expectAsked(page: Page, asked: string[], queries: string[]): Promise<void> {
	// oxlint-disable-next-line playwright/no-wait-for-timeout -- what is checked is that nothing happens
	await page.waitForTimeout(600)
	expect(asked).toEqual(queries)
}
