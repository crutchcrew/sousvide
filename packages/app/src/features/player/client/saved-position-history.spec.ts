import { sleep } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { announcePlaylistChange } from '#/lib/list-changes'

import { savePositions } from './saved-position'

function spyOnFetch() {
	return spyOn(globalThis, 'fetch')
}

/* The viewer leaves A while a save of it is unanswered, so its last position waits to be repeated. */
describe('savePositions when the viewer changes a playlist after leaving', () => {
	// New ones for each case: what was sent for a video is remembered as long as the page is open.
	let A = ''
	let B = ''
	let cases = 0

	let fetchSpy: ReturnType<typeof spyOnFetch>
	let answer = Promise.withResolvers<Response>()

	beforeAll(() => {
		Object.defineProperty(globalThis, 'document', { configurable: true, value: new EventTarget() })
	})

	afterAll(() => {
		Reflect.deleteProperty(globalThis, 'document')
	})

	beforeEach(() => {
		cases += 1
		A = `videoA${cases}`
		B = `videoB${cases}`
		answer = Promise.withResolvers<Response>()
		fetchSpy = spyOnFetch()
		fetchSpy.mockImplementation(
			Object.assign(async () => Response.json({}), { preconnect: fetch.preconnect }),
		)
		fetchSpy.mockReturnValueOnce(answer.promise)

		const stop = savePositions({
			videoId: A,
			position: () => 20,
			on: (_name, handler) => {
				handler({ videoId: A, seconds: 10, leaving: false })

				return () => {
					// Nothing else is offered.
				}
			},
		})

		stop()
	})

	afterEach(() => {
		fetchSpy.mockRestore()
	})

	/* The positions sent once the first request has its answer. */
	async function settled() {
		answer.resolve(Response.json({}))
		await sleep(0)

		return fetchSpy.mock.calls.map(([, init]) => init?.body)
	}

	it.each([
		['marks the video as watched', 'HL', true],
		['removes the video on the History page', 'HLviewer', true],
		['clears the history', 'HL', false],
	])('sends the last position but does not repeat it when the viewer %s', async (_, id, named) => {
		announcePlaylistChange(id, named ? A : undefined)

		expect(await settled()).toEqual(['{"progress":10}', '{"progress":20}'])
	})

	it.each([
		['takes another video out of the history', 'HL', true],
		['reorders another playlist', 'PLhl', false],
	])('still repeats the last position when the viewer %s', async (_, id, named) => {
		announcePlaylistChange(id, named ? B : undefined)

		expect(await settled()).toEqual(['{"progress":10}', '{"progress":20}', '{"progress":20}'])
	})

	it('still repeats the last position when the video leaves Watch later', async () => {
		announcePlaylistChange('WL', A)

		expect(await settled()).toHaveLength(3)
	})
})
