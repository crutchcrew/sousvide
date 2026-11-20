// oxlint-disable eslint/no-bitwise -- this file writes MPEG-TS and ADTS headers bit by bit

/* TS transmuxing, the app's fallback for HLS, on the main thread and in transmuxer-worker.js, which
 * nothing else here loads. The input is a synthetic AAC-in-MPEG-TS segment. */

import { sleep } from 'bun'

import * as v from 'valibot'

import type { Shaka, TransmuxReference, TransmuxStream } from './lib/shaka-api.ts'

const PMT_PID = 0x10_00

const AUDIO_PID = 0x1_01

// One AAC LC frame of stereo silence
const SILENT_FRAME = [0x21, 0x00, 0x49, 0x90, 0x02, 0x19, 0x00, 0x23, 0x80]

function crc32(bytes: readonly number[]): number {
	let crc = 0xff_ff_ff_ff

	for (const byte of bytes) {
		crc = (crc ^ (byte << 24)) >>> 0

		for (let bit = 0; bit < 8; bit += 1) {
			crc = crc & 0x80_00_00_00 ? ((crc << 1) ^ 0x04_c1_1d_b7) >>> 0 : (crc << 1) >>> 0
		}
	}

	return crc
}

/** A PSI section with its pointer field, as PAT and PMT packets carry it. */
function section(tableId: number, body: readonly number[]): number[] {
	const length = 5 + body.length + 4

	const bytes = [
		tableId,
		0xb0 | (length >> 8),
		length & 0xff,
		0x00,
		0x01,
		0xc1,
		0x00,
		0x00,
		...body,
	]

	const crc = crc32(bytes)

	return [0x00, ...bytes, crc >>> 24, (crc >> 16) & 0xff, (crc >> 8) & 0xff, crc & 0xff]
}

/** 188-byte TS packets for one payload unit, the last padded with adaptation-field stuffing. */
function packets(pid: number, payload: readonly number[], counters: Map<number, number>): number[] {
	const out: number[] = []

	for (let offset = 0; offset < payload.length; offset += 184) {
		const counter = counters.get(pid) ?? 0
		counters.set(pid, (counter + 1) & 0x0f)
		const chunk = payload.slice(offset, offset + 184)
		const header = [0x47, (offset === 0 ? 0x40 : 0) | (pid >> 8), pid & 0xff]
		const stuffing = 184 - chunk.length

		if (stuffing === 0) {
			out.push(...header, 0x10 | counter, ...chunk)
		} else {
			const field =
				stuffing === 1
					? [0]
					: [stuffing - 1, 0x00, ...Array.from({ length: stuffing - 2 }, () => 0xff)]

			out.push(...header, 0x30 | counter, ...field, ...chunk)
		}
	}

	return out
}

function adtsFrame(): number[] {
	const length = 7 + SILENT_FRAME.length

	// MPEG-4, no CRC, AAC LC, 48 kHz, stereo
	return [
		0xff,
		0xf1,
		0x4c,
		0x80 | (length >> 11),
		(length >> 3) & 0xff,
		((length & 7) << 5) | 0x1f,
		0xfc,
		...SILENT_FRAME,
	]
}

function pts(value: number): number[] {
	return [
		0x21,
		(value >> 22) & 0xff,
		(((value >> 15) & 0x7f) << 1) | 1,
		(value >> 7) & 0xff,
		((value & 0x7f) << 1) | 1,
	]
}

/** Six PES packets of eight ADTS frames each, about one second. */
export function aacTsSegment(): Uint8Array {
	const counters = new Map<number, number>()

	const pmt = [
		0xe0 | (AUDIO_PID >> 8),
		AUDIO_PID & 0xff,
		0xf0,
		0x00,
		0x0f,
		0xe0 | (AUDIO_PID >> 8),
		AUDIO_PID & 0xff,
		0xf0,
		0x00,
	]

	const bytes = [
		...packets(0, section(0x00, [0x00, 0x01, 0xe0 | (PMT_PID >> 8), PMT_PID & 0xff]), counters),
		...packets(PMT_PID, section(0x02, pmt), counters),
	]

	for (let pes = 0; pes < 6; pes += 1) {
		const frames = Array.from({ length: 8 }, adtsFrame).flat()
		const body = [0x80, 0x80, 0x05, ...pts(90_000 + pes * 8 * 1920), ...frames]
		const unit = [0x00, 0x00, 0x01, 0xc0, body.length >> 8, body.length & 0xff, ...body]
		bytes.push(...packets(AUDIO_PID, unit, counters))
	}

	return new Uint8Array(bytes)
}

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
			// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the worker bundle's output boundary; the reply is parsed with valibot below
			postMessage: (message: unknown): void => {
				posted.push(message)
			},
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
