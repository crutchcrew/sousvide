import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { MIN_CHANNELS } from '../src/constants'
import worker from './index'
import { memoryStore, upstreamList } from './testing'

const url = 'https://aislist.example/v1/blocklist.json'

function stored() {
	return memoryStore({ etag: '"one"', count: 1 }).store
}

async function send(request: Request, store = stored()) {
	const tasks: Promise<unknown>[] = []

	const response = await worker.fetch(
		request,
		{ LISTS: store },
		{
			waitUntil: (task) => {
				tasks.push(task)
			},
		},
	)

	return { response, tasks }
}

describe('worker', () => {
	afterEach(() => {
		mock.restore()
	})

	it('serves the stored list as cacheable JSON', async () => {
		const { response, tasks } = await send(new Request(url))

		expect(response.status).toBe(200)
		expect(await response.text()).toBe('stored')
		expect(Object.fromEntries(response.headers)).toEqual({
			'cache-control': 'public, max-age=3600',
			'content-type': 'application/json; charset=utf-8',
			etag: '"one"',
		})
		expect(tasks).toEqual([])
	})

	it.each(['"one"', 'W/"one"', '"other", W/"one"'])(
		'answers If-None-Match %s with 304',
		async (tag) => {
			const { response } = await send(new Request(url, { headers: { 'if-none-match': tag } }))

			expect(response.status).toBe(304)
			expect(await response.text()).toBe('')
		},
	)

	it('sends the list again when the ETag is another one', async () => {
		const { response } = await send(new Request(url, { headers: { 'if-none-match': '"other"' } }))

		expect(response.status).toBe(200)
	})

	it('answers HEAD without a body', async () => {
		const { response } = await send(new Request(url, { method: 'HEAD' }))

		expect(response.status).toBe(200)
		expect(await response.text()).toBe('')
	})

	it('refuses other methods and paths', async () => {
		const post = await send(new Request(url, { method: 'POST' }))
		const root = await send(new Request('https://aislist.example/'))

		expect([post.response.status, root.response.status]).toEqual([405, 404])
	})

	it('fills an empty store on the first request', async () => {
		const { store } = memoryStore()

		spyOn(globalThis, 'fetch').mockResolvedValue(new Response(upstreamList(MIN_CHANNELS).text))

		const first = await send(new Request(url), store)

		expect(first.response.status).toBe(503)
		expect(first.response.headers.get('retry-after')).toBe('60')

		await Promise.all(first.tasks)

		const second = await send(new Request(url), store)

		expect(second.response.status).toBe(200)
		expect(await second.response.json()).toMatchObject({ count: MIN_CHANNELS })
	})
})
