// oxlint-disable eslint/no-bitwise -- this file writes MPEG-TS and ADTS headers bit by bit

/* Synthetic MPEG-TS segments for the transmux smoke test. */

const PMT_PID = 0x10_00

const AUDIO_PID = 0x1_01

const VIDEO_PID = 0x1_00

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

/** A 33-bit PES timestamp. Past 2^32, where bitwise operators would drop the top bit. */
function timestamp(prefix: number, value: number): number[] {
	const top = Math.floor(value / 2 ** 30)

	return [
		(prefix << 4) | (top << 1) | 1,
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
		const body = [0x80, 0x80, 0x05, ...timestamp(2, 90_000 + pes * 8 * 1920), ...frames]
		const unit = [0x00, 0x00, 0x01, 0xc0, body.length >> 8, body.length & 0xff, ...body]
		bytes.push(...packets(AUDIO_PID, unit, counters))
	}

	return new Uint8Array(bytes)
}

// High profile, 1280x720, and its picture parameters
const SPS = [
	0x67, 0x64, 0x00, 0x1f, 0xac, 0xd9, 0x40, 0x50, 0x05, 0xbb, 0x01, 0x6c, 0x80, 0x00, 0x00, 0x03,
	0x00, 0x80, 0x00, 0x00, 0x1e, 0x07, 0x8c, 0x18, 0xcb,
]

const PPS = [0x68, 0xeb, 0xe3, 0xcb, 0x22, 0xc0]

const START_CODE = [0x00, 0x00, 0x00, 0x01]

/**
 * One second of a live stream that has run for 13 hours: 30 H.264 pictures in PES packets of unstated
 * length, B-frame timestamps, and AAC in the same segment. The slices are filler: the transmuxer
 * reads their NAL headers only.
 */
export function muxedTsSegment(): Uint8Array {
	const counters = new Map<number, number>()
	const start = 13 * 3600 * 90_000

	const pmt = [
		224 | (VIDEO_PID >> 8),
		VIDEO_PID & 255,
		240,
		0,
		27,
		224 | (VIDEO_PID >> 8),
		VIDEO_PID & 255,
		240,
		0,
		15,
		224 | (AUDIO_PID >> 8),
		AUDIO_PID & 255,
		240,
		0,
	]

	const bytes = [
		...packets(0, section(0x00, [0x00, 0x01, 0xe0 | (PMT_PID >> 8), PMT_PID & 0xff]), counters),
		...packets(PMT_PID, section(0x02, pmt), counters),
	]

	for (let picture = 0; picture < 30; picture += 1) {
		const dts = start + picture * 3000
		const slice = Array.from({ length: 700 }, () => 0xab)

		const units = [
			[0x09, 0xf0],
			...(picture === 0 ? [SPS, PPS, [0x65, 0x88, ...slice]] : [[0x41, 0x9a, ...slice]]),
		]

		const stamps = [...timestamp(3, dts + 3000 * (1 + (picture % 3))), ...timestamp(1, dts)]
		const header = [0x00, 0x00, 0x01, 0xe0, 0x00, 0x00, 0x80, 0xc0, 0x0a, ...stamps]
		const payload = units.flatMap((unit) => [START_CODE, unit]).flat()
		bytes.push(...packets(VIDEO_PID, [...header, ...payload], counters))

		if (picture % 5 === 0) {
			const frames = Array.from({ length: 8 }, adtsFrame).flat()
			const body = [0x80, 0x80, 0x05, ...timestamp(2, dts), ...frames]
			const unit = [0x00, 0x00, 0x01, 0xc0, body.length >> 8, body.length & 0xff, ...body]
			bytes.push(...packets(AUDIO_PID, unit, counters))
		}
	}

	return new Uint8Array(bytes)
}
