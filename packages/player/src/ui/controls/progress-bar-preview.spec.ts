import { sleep } from 'bun'
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { compose } from '../../../tests/harness/compose'
import type { PlayerSpec } from '../player.state'

const { flushSync, unmount } = await import('svelte')

/** A video whose whole storyboard is one sheet, under its own path. */
function videoWithSheet(videoId: string): PlayerSpec {
	return {
		videoId,
		type: 'video',
		title: videoId,
		poster: '',
		storyboard: {
			width: 160,
			height: 90,
			columns: 5,
			rows: 5,
			count: 25,
			sheets: 1,
			interval: 4000,
			sheetUrl: `/sheets/${videoId}/{sheet}`,
		},
	}
}

async function load(composed: Awaited<ReturnType<typeof compose>>, spec: PlayerSpec) {
	composed.set({ spec })
	flushSync()
	await sleep(0)
	flushSync()
}

describe('Player.ProgressBarPreview', () => {
	const mounted: object[] = []
	/** The sheets that are held, as object URLs. */
	const held = new Set<string>()
	let requests: { url: string; answer: () => void }[] = []

	beforeEach(() => {
		requests = []
		held.clear()
		spyOn(globalThis, 'fetch').mockImplementation(
			Object.assign(
				async (url: string | URL | Request) => {
					const sheet = Promise.withResolvers<Response>()
					requests.push({
						url: `${url instanceof Request ? url.url : url}`,
						answer: () => {
							sheet.resolve(new Response('sheet'))
						},
					})

					return sheet.promise
				},
				{ preconnect: fetch.preconnect },
			),
		)
		let made = 0
		spyOn(URL, 'createObjectURL').mockImplementation(() => {
			made += 1
			held.add(`blob:${made}`)

			return `blob:${made}`
		})
		spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
			held.delete(url)
		})
	})

	afterEach(async () => {
		await Promise.all(mounted.splice(0).map(async (component) => unmount(component)))
		document.body.innerHTML = ''
	})

	async function hovered(spec: PlayerSpec) {
		const composed = await compose({ spec, controls: true, preview: true }, mounted)
		const bar = composed.target.querySelector('input[aria-label="Seek"]')?.parentElement

		if (!bar) {
			throw new Error('no seek bar')
		}

		bar.getBoundingClientRect = () => new DOMRect(0, 0, 100, 3)
		// The bar learns the duration from the engine on the next media event.
		composed.video.dispatchEvent(new Event('durationchange'))
		bar.dispatchEvent(new PointerEvent('pointerenter', { clientX: 50 }))
		flushSync()

		return composed
	}

	it("lets go of the last video's sheets, and fetches them again when it comes back", async () => {
		const composed = await hovered(videoWithSheet('videoAAAAAA'))
		requests[0]?.answer()
		await sleep(0)
		expect(held).toEqual(new Set(['blob:1']))

		await load(composed, videoWithSheet('videoBBBBBB'))
		expect(held).toEqual(new Set())

		await load(composed, videoWithSheet('videoAAAAAA'))
		expect(requests.map(({ url }) => url)).toEqual([
			'/sheets/videoAAAAAA/0',
			'/sheets/videoBBBBBB/0',
			'/sheets/videoAAAAAA/0',
		])
	})

	it("drops the last video's sheet when it arrives late", async () => {
		const composed = await hovered(videoWithSheet('videoAAAAAA'))
		await load(composed, videoWithSheet('videoBBBBBB'))

		requests[0]?.answer()
		await sleep(0)
		expect(held).toEqual(new Set())

		requests[1]?.answer()
		await sleep(0)
		expect(held.size).toBe(1)
	})
})
