import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test'

import { Window } from 'happy-dom'

import { diagnosticBatch } from '../diagnostics'
import { DiagnosticsUpload } from './diagnostics-upload'

const page = new Window()

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

const queues: DiagnosticsUpload[] = []

function collector() {
	const upload = new DiagnosticsUpload(() => ({
		sessionId: crypto.randomUUID(),
		videoId: 'abcdefghijk',
		protocol: 'sabr',
		userAgent: 'Test browser',
	}))

	queues.push(upload)

	return upload
}

function spyOnFetch() {
	return spyOn(globalThis, 'fetch').mockResolvedValue(new Response())
}

function spyOnBeacon() {
	return spyOn(navigator, 'sendBeacon').mockReturnValue(true)
}

describe('DiagnosticsUpload', () => {
	let fetchSpy: ReturnType<typeof spyOnFetch>

	let beaconSpy: ReturnType<typeof spyOnBeacon>

	beforeAll(() => {
		Object.defineProperty(globalThis, 'navigator', { configurable: true, value: page.navigator })

		fetchSpy = spyOnFetch()
		beaconSpy = spyOnBeacon()
	})

	afterEach(() => {
		for (const queue of queues.splice(0)) {
			queue.dispose()
		}

		fetchSpy.mockClear()
		beaconSpy.mockClear()
	})

	afterAll(async () => {
		fetchSpy.mockRestore()
		beaconSpy.mockRestore()

		if (originalNavigator) {
			Object.defineProperty(globalThis, 'navigator', originalNavigator)
		} else {
			Reflect.deleteProperty(globalThis, 'navigator')
		}

		await page.happyDOM.close()
	})

	async function uploaded() {
		const body = fetchSpy.mock.calls.at(-1)?.[1]?.body

		if (!(body instanceof Blob)) {
			throw new TypeError('Expected JSON Blob')
		}

		return diagnosticBatch.assert(JSON.parse(await body.text()))
	}

	it.each(['network', 'status'] as const)(
		'retains failed %s uploads and throttles pending flushes',
		async (failure) => {
			const now = spyOn(performance, 'now').mockReturnValue(10_000)
			const upload = collector()

			if (failure === 'network') {
				fetchSpy.mockRejectedValueOnce(new Error('Offline'))
			} else {
				fetchSpy.mockResolvedValueOnce(new Response(null, { status: 503 }))
			}

			try {
				upload.record({ t: 1, type: 'retry', attempt: 1 })
				upload.flush()
				await Promise.resolve()
				upload.record({ t: 2, type: 'retry', attempt: 2 })

				const timer = setTimeout(() => {
					// Pending flushes are driven manually below.
				}, 0)

				clearTimeout(timer)
				const timeout = spyOn(globalThis, 'setTimeout').mockReturnValue(timer)
				upload.flush()
				upload.flush()
				const [[callback, delay]] = timeout.mock.calls
				expect(timeout).toHaveBeenCalledTimes(1)
				expect(delay).toBe(5000)
				timeout.mockRestore()
				expect(fetchSpy).toHaveBeenCalledTimes(1)
				now.mockReturnValue(15_000)
				callback()
				const payload = await uploaded()

				expect(payload.events).toMatchObject([{ attempt: 1 }, { attempt: 2 }])
				expect(fetchSpy).toHaveBeenCalledTimes(2)
			} finally {
				now.mockRestore()
			}
		},
	)

	it('keeps events recorded during an in-flight successful upload', async () => {
		const upload = collector()
		const pending = Promise.withResolvers<Response>()
		fetchSpy.mockReturnValueOnce(pending.promise)
		upload.record({ t: 1, type: 'retry', attempt: 1 })
		upload.flush()
		upload.record({ t: 2, type: 'retry', attempt: 2 })
		pending.resolve(new Response())
		await Promise.resolve()
		upload.flush(true)
		const body = beaconSpy.mock.calls.at(-1)?.[1]

		if (!(body instanceof Blob)) {
			throw new TypeError('Expected JSON Blob')
		}

		const payload = diagnosticBatch.assert(JSON.parse(await body.text()))
		expect(payload.events).toMatchObject([{ attempt: 2 }])
	})
})
