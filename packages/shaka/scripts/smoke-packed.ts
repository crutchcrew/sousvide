import type { Shaka } from './lib/shaka-api.ts'

/** An ID3 tag with nothing in it, which starts a packed audio segment. */
const ID3 = [0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]

/** An ADTS frame of AAC LC, 48 kHz, whose payload holds the bytes of an MP3 frame header. */
const FRAME = [255, 241, 76, 128, 1, 255, 252, 255, 255, 255, 255, 255, 255, 255, 255]

/** Bare AAC, as YouTube's live HLS has its audio; bytes inside a frame that look like MP3 must not fail it. */
export async function checkPackedTransmux(shaka: Shaka): Promise<string[]> {
	const transmuxer = new shaka.transmuxer.TsTransmuxer('audio/mp2t')
	const uris = ['https://example.com/packed.ts']

	const stream = {
		id: 1,
		codecs: 'mp4a.40.2',
		channelsCount: 2,
		audioSamplingRate: 48_000,
		language: 'en',
	}

	const reference = {
		discontinuitySequence: 0,
		startTime: 0,
		endTime: 2048 / 48_000,
		uris,
		getUris: () => uris,
	}

	try {
		const segment = new Uint8Array([...ID3, ...FRAME, ...FRAME])
		const { data, init } = await transmuxer.transmux(segment, stream, reference, 10, 'audio')

		return init.length === 0 || data.length === 0 ? ['packed AAC transmux gave no media'] : []
	} catch (error) {
		return [`packed AAC transmux failed: ${JSON.stringify(error)}`]
	} finally {
		transmuxer.destroy()
	}
}
