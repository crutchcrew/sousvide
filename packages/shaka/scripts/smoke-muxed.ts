import { file } from 'bun'

import type { Shaka } from './lib/shaka-api.ts'

/** 1.92 s of H.264 and AAC in one MPEG-TS segment, a test pattern and a tone made with ffmpeg. */
const SEGMENT = new URL('fixtures/avc-aac.m2t', import.meta.url)

/** Both tracks of a muxed segment, as HLS streams carry them; a failure names the Shaka error (3018 is TRANSMUXING_FAILED). */
export async function checkMuxedTransmux(shaka: Shaka): Promise<string[]> {
	const failures: string[] = []
	const segment = new Uint8Array(await file(SEGMENT).arrayBuffer())
	const uris = ['https://example.com/muxed.ts']

	for (const contentType of ['video', 'audio']) {
		const transmuxer = new shaka.transmuxer.TsTransmuxer('video/mp2t')

		const stream = {
			id: 1,
			codecs: 'avc1.4d400a,mp4a.40.2',
			channelsCount: 2,
			audioSamplingRate: 48_000,
			language: 'en',
		}

		const reference = {
			discontinuitySequence: 0,
			startTime: 0,
			endTime: 1.92,
			uris,
			getUris: () => uris,
		}

		try {
			// oxlint-disable-next-line eslint/no-await-in-loop -- one track after the other keeps the report in order
			const { data, init } = await transmuxer.transmux(segment, stream, reference, 10, contentType)

			if (init.length === 0 || data.length === 0) {
				failures.push(`muxed TS ${contentType} transmux gave no media`)
			}
		} catch (error) {
			failures.push(`muxed TS ${contentType} transmux failed: ${JSON.stringify(error)}`)
		} finally {
			transmuxer.destroy()
		}
	}

	return failures
}
