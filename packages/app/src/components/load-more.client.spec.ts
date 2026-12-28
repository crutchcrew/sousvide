import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

import { Window } from 'happy-dom'

import { loadMore } from './load-more.client'

const GLOBALS = ['document', 'history', 'HTMLElement', 'fetch'] as const

const LOADED = JSON.stringify({
	locale: 'en',
	forms: { one: '{number} more result', other: '{number} more results' },
})

interface Section {
	day: string
	ids: string[]
}

function sections(days: Section[]): string {
	return days
		.map(
			({ day, ids }) =>
				`<section data-load-more-group="${day}"><h2>${day}</h2><ul>${ids
					.map((id) => `<li data-video-id="${id}"><a href="/watch?v=${id}">${id}</a></li>`)
					.join('')}</ul></section>`,
		)
		.join('')
}

/** A page of the history as its partial answers it. */
function historyPage(days: Section[], next: string | null): string {
	const link =
		next === null
			? ''
			: `<a href="/feed/history?cursor=${next}" rel="next" data-load-more data-partial="/partials/history?cursor=${next}" data-loaded-message='${LOADED}'>Older</a>`

	return `<div data-load-more-list>${sections(days)}</div>${link}`
}

function html(body: string): Response {
	return new Response(body, { headers: { 'Content-Type': 'text/html' } })
}

function nextLink(): HTMLAnchorElement | null {
	return document.querySelector('a[data-load-more]')
}

function listedIds(): string[] {
	return [...document.querySelectorAll<HTMLElement>('li')].map((row) => row.dataset.videoId ?? '')
}

describe('loadMore', () => {
	const originals = GLOBALS.map(
		(name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
	)

	let page = new Window()
	let leaving = new AbortController()
	/** What the script waits to come near the viewport: `scroll` reports the last link it watched. */
	let near: (() => void)[] = []
	const send = mock<(url: string) => Promise<Response>>()

	function watch(_link: Element, callback: () => void): () => void {
		near.push(callback)

		return () => {
			near = near.filter((entry) => entry !== callback)
		}
	}

	async function settle(): Promise<void> {
		await page.happyDOM.waitUntilComplete()
		await new Promise((resolve) => {
			setTimeout(resolve, 0)
		})
	}

	async function scroll(): Promise<void> {
		near.shift()?.()
		await settle()
	}

	/** Shows page one and lets the script load the page `response` answers, as the first scroll does. */
	async function open(days: Section[], response: Response | null): Promise<void> {
		document.body.innerHTML = historyPage(days, 'two')
		const first = nextLink()

		if (first) {
			await loadMore(first, Promise.resolve(response), { signal: leaving.signal, watch })
		}
	}

	beforeEach(() => {
		page = new Window({ url: 'http://localhost/feed/history' })
		leaving = new AbortController()
		near = []
		send.mockReset()

		const values = {
			document: page.document,
			history: page.history,
			HTMLElement: page.HTMLElement,
			fetch: send,
		}

		for (const name of GLOBALS) {
			Object.defineProperty(globalThis, name, {
				configurable: true,
				writable: true,
				value: values[name],
			})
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

	it('appends the next page, replaces the link and says how many rows came', async () => {
		await open(
			[{ day: '2026-12-02', ids: ['a'] }],
			html(historyPage([{ day: '2026-12-01', ids: ['b', 'c'] }], 'three')),
		)

		expect(listedIds()).toEqual(['a', 'b', 'c'])
		expect(nextLink()?.getAttribute('href')).toBe('/feed/history?cursor=three')
		expect(document.querySelector('[role="status"]')?.textContent).toBe('2 more results')
		expect(document.querySelector('[data-load-more-list]')?.hasAttribute('aria-busy')).toBe(false)

		send.mockResolvedValue(html(historyPage([{ day: '2026-11-30', ids: ['d'] }], null)))
		await scroll()

		expect(send.mock.calls[0]?.[0]).toBe('/partials/history?cursor=three')
		expect(listedIds()).toEqual(['a', 'b', 'c', 'd'])
	})

	it('goes on with a day that a page boundary split', async () => {
		await open(
			[{ day: '2026-12-02', ids: ['a'] }],
			html(
				historyPage(
					[
						{ day: '2026-12-02', ids: ['b'] },
						{ day: '2026-12-01', ids: ['c'] },
					],
					null,
				),
			),
		)

		expect([...document.querySelectorAll('h2')].map((day) => day.textContent)).toEqual([
			'2026-12-02',
			'2026-12-01',
		])
		expect(document.querySelector('section')?.querySelectorAll('li')).toHaveLength(2)
	})

	it('leaves out a row that is listed already', async () => {
		await open(
			[{ day: 'one', ids: ['a', 'b'] }],
			html(historyPage([{ day: 'one', ids: ['a', 'c'] }], null)),
		)

		expect(listedIds()).toEqual(['a', 'b', 'c'])
	})

	it('removes the link after the last page', async () => {
		await open([{ day: 'one', ids: ['a'] }], html(historyPage([{ day: 'one', ids: ['b'] }], null)))

		expect(nextLink()).toBeNull()
		expect(near).toHaveLength(0)
	})

	it.each([
		['the network fails', null],
		['the server refuses', new Response(null, { status: 429 })],
		['the answer is no list', html('<p>Sign in</p>')],
	])('leaves the link to navigate when %s', async (_reason, response) => {
		await open([{ day: 'one', ids: ['a'] }], response)

		let kept = true

		document.addEventListener('click', (event) => {
			kept = !event.defaultPrevented
			event.preventDefault()
		})
		nextLink()?.click()

		expect(kept).toBe(true)
		expect(listedIds()).toEqual(['a'])
		expect(near).toHaveLength(0)
		expect(send).not.toHaveBeenCalled()
	})

	it('offers to try again where the page has a line for it, and goes on from there', async () => {
		document.body.innerHTML = `${historyPage([{ day: 'one', ids: ['a'] }], 'two')}
			<div data-load-more-retry hidden><span></span><button hidden>Retry</button></div>`

		const first = nextLink()
		const row = document.querySelector<HTMLElement>('[data-load-more-retry]')
		const retry = row?.querySelector('button')

		if (first) {
			await loadMore(first, Promise.resolve(null), { signal: leaving.signal, watch })
		}

		expect([row?.hidden, retry?.hidden]).toEqual([false, false])

		// A click on the link while it tries again doesn't leave the page either.
		send.mockResolvedValueOnce(new Response(null, { status: 502 }))
		retry?.focus()
		retry?.click()
		nextLink()?.click()
		await settle()

		expect([row?.hidden, retry?.hidden]).toEqual([false, false])
		expect(document.activeElement).toBe(retry ?? null)

		// A page whose videos are all unplayable has no rows.
		send.mockResolvedValueOnce(html(historyPage([], 'three')))
		retry?.click()
		await settle()

		expect(document.querySelector('[role="status"]')?.textContent).toBe('')

		send.mockResolvedValueOnce(html(historyPage([{ day: 'one', ids: ['b'] }], 'four')))
		await scroll()

		expect(listedIds()).toEqual(['a', 'b'])
		expect([row?.hidden, retry?.hidden]).toEqual([true, true])
		expect(document.activeElement).toBe(document.querySelector('li:last-child'))
		expect(near).toHaveLength(1)
	})

	it('stops after five pages, then loads one per click and focuses its first row', async () => {
		let count = 0

		send.mockImplementation(async () => {
			count += 1

			return html(historyPage([{ day: 'one', ids: [`p${count}`] }], `c${count}`))
		})
		await open([{ day: 'one', ids: ['a'] }], html(historyPage([{ day: 'one', ids: ['p0'] }], 'c0')))

		for (let index = 0; index < 8; index += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Each page brings the link to the next.
			await scroll()
		}

		expect(listedIds()).toEqual(['a', 'p0', 'p1', 'p2', 'p3', 'p4'])
		expect(near).toHaveLength(0)

		nextLink()?.click()
		await settle()

		expect(listedIds().at(-1)).toBe('p5')
		expect(document.querySelector('li:last-child')).toBe(document.activeElement)
		expect(near).toHaveLength(0)
	})

	it('adds nothing to a page the visitor has left', async () => {
		document.body.innerHTML = historyPage([{ day: 'one', ids: ['a'] }], 'two')
		const answer = Promise.withResolvers<Response>()
		const first = nextLink()
		const loading = first && loadMore(first, answer.promise, { signal: leaving.signal, watch })

		leaving.abort()
		answer.resolve(html(historyPage([{ day: 'one', ids: ['b'] }], null)))
		await loading

		expect(listedIds()).toEqual(['a'])
	})
})
