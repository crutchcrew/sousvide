import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import {
	transcriptCueFactory,
	transcriptTrackFactory,
} from '@sousvide/player/testing/factories/transcript'

import { fetchTranscript } from './transcript'

const englishTrack = transcriptTrackFactory.build()

const autoTrack = transcriptTrackFactory.build({ kind: 'asr' })

const transcript = {
	tracks: [englishTrack, autoTrack],
	track: englishTrack,
	cues: transcriptCueFactory.buildList(2),
}

describe('fetchTranscript', () => {
	afterEach(() => {
		mock.restore()
	})

	it('asks for a manual track by its language and answers its tracks and cues', async () => {
		const upstream = spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(transcript))

		expect(await fetchTranscript('abcdefghijk', englishTrack)).toEqual(transcript)
		expect(upstream.mock.calls[0]?.[0]).toBe('/api/watch/abcdefghijk/transcript?lang=en')
	})

	it('asks for the auto-generated track of a language with kind=asr', async () => {
		const upstream = spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(transcript))

		await fetchTranscript('abcdefghijk', autoTrack)

		expect(upstream.mock.calls[0]?.[0]).toBe('/api/watch/abcdefghijk/transcript?lang=en&kind=asr')
	})

	it('rejects when the route answers an error', async () => {
		spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 503 }))

		const refused = fetchTranscript('abcdefghijk', englishTrack)

		// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's `rejects` matcher is a promise at run time.
		await expect(refused).rejects.toThrow('503')
	})
})
