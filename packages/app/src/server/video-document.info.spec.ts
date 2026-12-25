import { describe, expect, it } from 'bun:test'

import { videoInfoFactory } from '#tests/factories/video'
import { documentPlayerFactory } from '#tests/factories/video-document'

import { fetchVideoDocument } from './video-document'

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
