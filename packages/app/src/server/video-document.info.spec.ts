import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import type { Innertube } from 'youtubei.js'

import { videoInfoFactory } from '#tests/factories/video'
import { documentPlayerFactory } from '#tests/factories/video-document'

import { guard } from './upstream'
import { fetchVideoDocument } from './video-document'
import * as youtubeModule from './youtube'

/* The VISIONOS player response the document is built from carries no microformat. */
const visionosPlayer = documentPlayerFactory.build({ microformat: undefined })

function requester(player = visionosPlayer) {
	return async (path: string) => {
		const response = await Promise.resolve(path === '/player' ? { player } : { next: {} })

		return response
	}
}

function loading(info: ReturnType<typeof videoInfoFactory.build> | null) {
	return async () => {
		const loaded = await Promise.resolve(info)

		return loaded
	}
}

async function probeUnknown() {
	const health = await Promise.resolve('unknown' as const)

	return health
}

function missingNext(failure: string) {
	return async function request(path: string) {
		if (path === '/next') {
			if (failure === 'rejects') {
				throw new Error('status code 403')
			}

			return Promise.withResolvers<never>().promise
		}

		return { player: visionosPlayer }
	}
}

describe('fetchVideoDocument video info', () => {
	afterEach(() => {
		mock.restore()

		for (const circuit of Object.values(globalThis.sousvideUpstreamCircuits ?? {})) {
			Object.assign(circuit, { state: 'closed', failures: 0, openedAt: 0 })
		}
	})

	it('still asks for the player while timeouts of /next hold the browse circuit open', async () => {
		const timeout = new DOMException('The operation timed out.', 'TimeoutError')

		for (let attempt = 0; attempt < 5; attempt += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Each call advances the same circuit.
			await guard('innertube-browse', async () => {
				throw timeout
			}).catch(() => null)
		}

		// SAFETY: requestVideo only calls actions.execute; the client's private fields prevent structural typing.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- A stub cannot implement the unused private client surface.
		const client = {
			actions: { execute: async () => ({ data: visionosPlayer }) },
		} as unknown as Innertube

		spyOn(youtubeModule, 'youtube').mockResolvedValue(client)

		const document = await fetchVideoDocument('dQw4w9WgXcQ', undefined, {
			probe: probeUnknown,
			loadInfo: loading(null),
		})

		expect(document).toMatchObject({ title: 'Transformers', nextMissing: true })
	})

	for (const failure of ['rejects', 'hangs']) {
		it(`keeps the playable document when /next ${failure}`, async () => {
			const document = await fetchVideoDocument('dQw4w9WgXcQ', missingNext(failure), {
				probe: probeUnknown,
				loadInfo: loading(null),
			})

			expect(document).toMatchObject({
				title: 'Transformers',
				nextMissing: true,
				recommended: [],
			})
		})
	}

	it('fills the publish date and genre from the video info when the player has no microformat', async () => {
		const info = videoInfoFactory.build({ publishedAt: Date.UTC(2009, 9, 25), genre: 'Music' })

		const document = await fetchVideoDocument('dQw4w9WgXcQ', requester(), {
			probe: probeUnknown,
			loadInfo: loading(info),
		})

		expect(document).toMatchObject({
			publishDate: '2009-10-25T00:00:00.000Z',
			genre: 'Music',
			startedAt: null,
		})
	})
	it('keeps the microformat values when the player carries them', async () => {
		const info = videoInfoFactory.build({ publishedAt: Date.UTC(2009, 9, 25), genre: 'Music' })

		const document = await fetchVideoDocument(
			'dQw4w9WgXcQ',
			requester(documentPlayerFactory.build()),
			{ probe: probeUnknown, loadInfo: loading(info) },
		)

		expect(document).toMatchObject({ publishDate: '2026-01-01', genre: 'Education' })
	})
	it('leaves them empty when the video info is unavailable', async () => {
		const document = await fetchVideoDocument('dQw4w9WgXcQ', requester(), {
			probe: probeUnknown,
			loadInfo: loading(null),
		})

		expect(document).toMatchObject({ publishDate: '', genre: '', startedAt: null })
	})
	it('leaves them empty when the video info has no date or category', async () => {
		const info = videoInfoFactory.build({ publishedAt: null, genre: null })

		const document = await fetchVideoDocument('dQw4w9WgXcQ', requester(), {
			probe: probeUnknown,
			loadInfo: loading(info),
		})

		expect(document).toMatchObject({ publishDate: '', genre: '', startedAt: null })
	})
	it('reports when a live stream started as an ISO time', async () => {
		const info = videoInfoFactory.build({
			isLive: true,
			type: 'livestream',
			startedAt: Date.UTC(2026, 10, 4, 12),
		})

		const document = await fetchVideoDocument('jfKfPfyJRdk', requester(), {
			probe: probeUnknown,
			loadInfo: loading(info),
		})

		expect(document.startedAt).toBe('2026-11-04T12:00:00.000Z')
	})
})
