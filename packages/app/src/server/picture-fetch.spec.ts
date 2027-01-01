import { serve, sleep, type Server } from 'bun'
import { afterEach, describe, expect, it, spyOn } from 'bun:test'

import { stubFetch } from '#tests/helpers/proxy-rotation'

import { createPictureFetch } from './picture-fetch'

type Handler = (attempt: number) => Promise<Response>

interface Upstream {
	server: Server<undefined>
	/** How many requests each picture got. */
	asked: Map<string, number>
}

const SILENT = Promise.withResolvers<Response>().promise

/** A YouTube that answers each request for a picture as `handler` says, `attempt` counting from 1. */
function upstream(handler: Handler): Upstream {
	const asked = new Map<string, number>()

	const server = serve({
		port: 0,
		hostname: '127.0.0.1',
		async fetch(request) {
			const { pathname } = new URL(request.url)
			const attempt = (asked.get(pathname) ?? 0) + 1
			asked.set(pathname, attempt)

			return handler(attempt)
		},
	})

	return { server, asked }
}

/** Stalls on the first request for a picture and answers the next. */
async function stallOnce(attempt: number): Promise<Response> {
	return attempt === 1 ? SILENT : new Response('picture')
}

/** Sends a body in two parts, 150 ms apart. */
async function slowBody(): Promise<Response> {
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			controller.enqueue(new TextEncoder().encode('first '))
			await sleep(150)
			controller.enqueue(new TextEncoder().encode('last'))
			controller.close()
		},
	})

	return new Response(body)
}

function total(asked: Map<string, number>): number {
	return [...asked.values()].reduce((sum, count) => sum + count, 0)
}

describe('createPictureFetch', () => {
	let server: Server<undefined> | undefined

	function start(handler: Handler): { origin: string } & Pick<Upstream, 'asked'> {
		const { server: started, asked } = upstream(handler)
		server = started

		return { origin: started.url.origin, asked }
	}

	afterEach(async () => {
		spyOn(globalThis, 'fetch').mockRestore()
		await server?.stop(true)
	})

	it('gets over a request that stalls, long before the timeout', async () => {
		const { origin, asked } = start(stallOnce)
		const get = createPictureFetch({ timeoutMs: 4000, retryAfterMs: [50] })
		const started = performance.now()
		const response = await get(`${origin}/a`)

		expect(await response.text()).toBe('picture')
		expect(performance.now() - started).toBeLessThan(2000)
		expect(asked.get('/a')).toBe(2)
	})

	it('asks again on a new connection, not on one the pool kept', async () => {
		const fetcher = spyOn(globalThis, 'fetch')
		const { origin } = start(stallOnce)
		await createPictureFetch({ retryAfterMs: [20] })(`${origin}/a`)

		expect(fetcher.mock.calls.map(([, init]) => init?.keepalive)).toEqual([undefined, false])
	})

	it('leaves a slow first request running, and serves it when it answers first', async () => {
		const { origin, asked } = start(async (attempt) => {
			if (attempt > 1) {
				return SILENT
			}

			await sleep(150)

			return new Response('slow')
		})

		const response = await createPictureFetch({ retryAfterMs: [30] })(`${origin}/a`)

		expect(await response.text()).toBe('slow')
		expect(asked.get('/a')).toBe(2)
	})

	it('keeps a body that outlasts the retry times', async () => {
		const { origin, asked } = start(slowBody)

		const response = await createPictureFetch({ retryAfterMs: [30] })(`${origin}/a`)

		expect(await response.text()).toBe('first last')
		expect(asked.get('/a')).toBe(1)
	})

	it.each([403, 404, 429, 500, 503])(
		'takes a %d for an answer and never repeats it',
		async (status) => {
			const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
				stubFetch(async () => new Response(null, { status })),
			)

			const response = await createPictureFetch({ retryAfterMs: [10, 20] })('https://i.ytimg.com/a')
			await sleep(60)

			expect(response.status).toBe(status)
			expect(fetcher).toHaveBeenCalledTimes(1)
		},
	)

	it('reports an error at once, without asking again', async () => {
		const refused = new Error('ECONNREFUSED')

		const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
			stubFetch(async () => {
				throw refused
			}),
		)

		const get = createPictureFetch({ retryAfterMs: [10] })
		expect(await get('https://i.ytimg.com/a').catch((error) => error)).toBe(refused)
		await sleep(40)
		expect(fetcher).toHaveBeenCalledTimes(1)
	})

	it('gives up at the timeout, and bounds the extra requests while nothing answers', async () => {
		const { origin, asked } = start(async () => SILENT)
		const get = createPictureFetch({ timeoutMs: 300, retryAfterMs: [40, 80], maxRetries: 4 })
		const started = performance.now()

		const results = await Promise.all(
			Array.from({ length: 40 }, async (_, index) =>
				get(`${origin}/${index}`).then(
					() => 'answered',
					() => 'failed',
				),
			),
		)

		expect(new Set(results)).toEqual(new Set(['failed']))
		expect(performance.now() - started).toBeLessThan(2000)
		expect(total(asked)).toBe(44)
	})

	it('has its extra requests back once they end', async () => {
		const { origin, asked } = start(stallOnce)
		const get = createPictureFetch({ timeoutMs: 2000, retryAfterMs: [20], maxRetries: 1 })

		for (const path of ['/a', '/b', '/c']) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- One after another is what is tested.
			const response = await get(`${origin}${path}`)
			expect(response.status).toBe(200)
		}

		expect(total(asked)).toBe(6)
	})
})
