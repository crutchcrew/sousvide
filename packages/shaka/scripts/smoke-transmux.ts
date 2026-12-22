/* TS transmuxing, the app's fallback for HLS, on the main thread and in transmuxer-worker.js, which
 * nothing else here loads. The inputs are synthetic: an AAC-only segment, and H.264 with AAC as a live
 * HLS stream carries them. */

import { sleep } from 'bun'

import * as v from 'valibot'

import type { Shaka, TransmuxReference, TransmuxStream } from './lib/shaka-api.ts'
import { aacTsSegment, muxedTsSegment } from './lib/ts-segments.ts'

const STREAM: TransmuxStream = {
	id: 1,
	codecs: 'mp4a.40.2',
	channelsCount: 2,
	audioSamplingRate: 48_000,
	language: 'en',
}

const REFERENCE: Omit<TransmuxReference, 'getUris'> = {
	discontinuitySequence: 0,
	startTime: 0,
	endTime: 1.024,
	uris: ['https://example.com/a.ts'],
}

/** The top-level MP4 boxes of `bytes`. */
function boxes(bytes: Uint8Array): string[] {
	const names: string[] = []

	for (let offset = 0; offset + 8 <= bytes.length;) {
		const size = new DataView(bytes.buffer, bytes.byteOffset + offset).getUint32(0)
		names.push(new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8)))
		offset += Math.max(size, 8)
	}

	return names
}

function same(a: Uint8Array, b: Uint8Array): boolean {
	return a.length === b.length && a.every((byte, i) => byte === b[i])
}

/** The commands TransmuxerProxy sends the worker. */
type Command =
	| { cmd: 'init'; id: number; mimeType: string; priority: null; typeSupport: string[] }
	| {
			cmd: 'transmux'
			id: number
			reqId: number
			data: ArrayBuffer
			streamProps: TransmuxStream
			refProps: Omit<TransmuxReference, 'getUris'>
			duration: number
			contentType: string
	  }

type Listener = (event: { data: Command }) => void

const BUFFER = v.instance(ArrayBuffer)

/** The worker's output for a transmux command; `init` is null or absent when there is none. */
const TransmuxedOutput = v.object({ data: BUFFER, init: v.nullish(BUFFER) })

const Transmuxed = v.object({ cmd: v.literal('transmuxed'), output: TransmuxedOutput })

/** The worker's transmuxed output, or the JSON of the reply it sent instead. */
type WorkerAnswer =
	| { transmuxed: true; output: v.InferOutput<typeof TransmuxedOutput> }
	| { transmuxed: false; json: string }

/** The worker bundle, loaded into a stand-in worker scope and driven by messages like TransmuxerProxy's. */
async function transmuxInWorker(workerPath: string, segment: Uint8Array): Promise<WorkerAnswer> {
	const realSelf = globalThis.self
	const listeners: Listener[] = []
	const posted: unknown[] = []

	// oxlint-disable-next-line typescript/no-extraneous-class -- the worker bundle only checks `self instanceof DedicatedWorkerGlobalScope`
	class DedicatedWorkerGlobalScope {}

	function send(data: Command): void {
		for (const listener of listeners) {
			listener({ data })
		}
	}

	Object.assign(globalThis, { DedicatedWorkerGlobalScope })
	Object.assign(globalThis, {
		self: Object.assign(new DedicatedWorkerGlobalScope(), {
			addEventListener: (_type: string, listener: Listener): void => {
				listeners.push(listener)
			},
			// The worker bundle's output boundary: the reply is parsed with valibot below
			postMessage: ((message) => {
				posted.push(message)
			}) satisfies typeof postMessage,
			console,
		}),
	})

	try {
		await import(workerPath)

		send({ cmd: 'init', id: 1, mimeType: 'audio/mp2t', priority: null, typeSupport: [] })
		send({
			cmd: 'transmux',
			id: 1,
			reqId: 1,
			data: new Uint8Array(segment).buffer,
			streamProps: STREAM,
			refProps: REFERENCE,
			duration: 10,
			contentType: 'audio',
		})

		for (let tries = 0; tries < 100 && posted.length === 0; tries += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- polling the stand-in scope's outbox
			await sleep(10)
		}

		const [reply] = posted
		const parsed = v.safeParse(Transmuxed, reply)

		return parsed.success
			? { transmuxed: true, output: parsed.output.output }
			: { transmuxed: false, json: JSON.stringify(reply) }
	} finally {
		Object.assign(globalThis, { self: realSelf })
		Reflect.deleteProperty(globalThis, 'DedicatedWorkerGlobalScope')
	}
}

/** Both tracks of a muxed live segment; a failure names the Shaka error code (3018 is TRANSMUXING_FAILED). */
export async function checkMuxedTransmux(shaka: Shaka): Promise<string[]> {
	const failures: string[] = []
	const segment = muxedTsSegment()
	const reference = { ...REFERENCE, getUris: (): string[] => REFERENCE.uris }

	for (const contentType of ['video', 'audio']) {
		const transmuxer = new shaka.transmuxer.TsTransmuxer('video/mp2t')
		const stream = { ...STREAM, codecs: 'avc1.64001f,mp4a.40.2' }

		try {
			// oxlint-disable-next-line eslint/no-await-in-loop -- one track after the other keeps the report in order
			const { data, init } = await transmuxer.transmux(segment, stream, reference, 10, contentType)

			if (init.length === 0 || boxes(data).join(',') !== 'moof,mdat') {
				failures.push(`muxed TS ${contentType} transmux gave ${boxes(data).join(',')}`)
			}
		} catch (error) {
			failures.push(`muxed TS ${contentType} transmux failed: ${JSON.stringify(error)}`)
		} finally {
			transmuxer.destroy()
		}
	}

	return failures
}

export async function checkTransmux(shaka: Shaka, workerPath: string): Promise<string[]> {
	const failures: string[] = []
	const segment = aacTsSegment()
	const reference = { ...REFERENCE, getUris: (): string[] => REFERENCE.uris }
	const transmuxer = new shaka.transmuxer.TsTransmuxer('audio/mp2t')
	const main = await transmuxer.transmux(segment, { ...STREAM }, reference, 10, 'audio')
	transmuxer.destroy()

	if (main.init.length === 0 || boxes(main.data).join(',') !== 'moof,mdat') {
		failures.push(`main-thread TS transmux gave ${boxes(main.data).join(',')}`)
	}

	const answer = await transmuxInWorker(workerPath, segment)

	if (!answer.transmuxed) {
		failures.push(`worker answered ${answer.json}`)
	} else if (
		!same(new Uint8Array(answer.output.data), main.data) ||
		!same(new Uint8Array(answer.output.init ?? new ArrayBuffer(0)), main.init)
	) {
		failures.push('worker and main-thread transmux output differ')
	}

	return failures
}
