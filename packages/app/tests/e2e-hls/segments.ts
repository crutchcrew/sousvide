/* The HLS specs' segments: the Shaka smoke test's fixture moved along the timeline, whole or split into its tracks. */
import { file } from 'bun'

/** The fixture's length. */
export const SEGMENT_SECS = 1.92

const PACKET_BYTES = 188

const segment = new Uint8Array(
	await file(new URL('../../../shaka/scripts/fixtures/avc-aac.m2t', import.meta.url)).arrayBuffer(),
)

function concat(parts: ArrayLike<number>[]): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 0))
	let offset = 0

	for (const part of parts) {
		bytes.set(part, offset)
		offset += part.length
	}

	return bytes
}

/** The `width` bits of `value` above its lowest `low`. */
function bits(value: number, low: number, width: number): number {
	return Math.floor(value / 2 ** low) % 2 ** width
}

/** Adds `ticks` to the 33-bit timestamp that starts at `offset`, keeping its prefix and marker bits. */
function shift(bytes: Uint8Array, offset: number, ticks: number): void {
	const [a = 0, b = 0, c = 0, d = 0, e = 0] = bytes.subarray(offset, offset + 5)

	const value =
		bits(a, 1, 3) * 2 ** 30 +
		b * 2 ** 22 +
		bits(c, 1, 7) * 2 ** 15 +
		d * 2 ** 7 +
		bits(e, 1, 7) +
		ticks

	bytes.set(
		[
			bits(a, 4, 4) * 16 + bits(value, 30, 3) * 2 + 1,
			bits(value, 22, 8),
			bits(value, 15, 7) * 2 + 1,
			bits(value, 7, 8),
			bits(value, 0, 7) * 2 + 1,
		],
		offset,
	)
}

/** How far position `index` is from the fixture's own, in 90 kHz ticks. */
function ticksAt(index: number): number {
	return Math.round(index * SEGMENT_SECS * 90_000)
}

/** The PID of the packet at `start`, where its payload begins, and whether a PES packet does there. */
function packetAt(bytes: Uint8Array, start: number) {
	const adaptation = bits(bytes[start + 3] ?? 0, 5, 1) * (1 + (bytes[start + 4] ?? 0))
	const payload = start + 4 + adaptation

	return {
		pid: bits(bytes[start + 1] ?? 0, 0, 5) * 256 + (bytes[start + 2] ?? 0),
		payload,
		startsPes:
			bits(bytes[start + 1] ?? 0, 6, 1) === 1 &&
			bytes[payload] === 0 &&
			bytes[payload + 1] === 0 &&
			bytes[payload + 2] === 1,
	}
}

/** The fixture's audio track: its PID, its first timestamp as the 5 bytes a PES header has, and its ADTS frames. */
function demuxAudio(bytes: Uint8Array) {
	const frames: number[] = []
	let audioPid: number | null = null
	let timestamp = new Uint8Array()

	for (let start = 0; start < bytes.length; start += PACKET_BYTES) {
		const { pid, payload, startsPes } = packetAt(bytes, start)

		// Stream ids 0xC0 to 0xDF are audio.
		if (audioPid === null && startsPes && bits(bytes[payload + 3] ?? 0, 5, 3) === 6) {
			audioPid = pid
			timestamp = bytes.slice(payload + 9, payload + 14)
		}

		if (pid === audioPid) {
			const header = startsPes ? 9 + (bytes[payload + 8] ?? 0) : 0
			frames.push(...bytes.subarray(payload + header, start + PACKET_BYTES))
		}
	}

	return { audioPid, timestamp, frames }
}

const audio = demuxAudio(segment)

/** The audio at position `index` as packed audio: an ID3 tag with its timestamp, then ADTS frames. */
export function audioAt(index: number): Uint8Array<ArrayBuffer> {
	const encoder = new TextEncoder()
	const owner = encoder.encode('com.apple.streaming.transportStreamTimestamp\0')
	const timestamp = new Uint8Array(8)
	const [a = 0, b = 0, c = 0, d = 0, e = 0] = audio.timestamp

	const ticks =
		bits(a, 1, 3) * 2 ** 30 +
		b * 2 ** 22 +
		bits(c, 1, 7) * 2 ** 15 +
		d * 2 ** 7 +
		bits(e, 1, 7) +
		ticksAt(index)

	new DataView(timestamp.buffer).setBigUint64(0, BigInt(ticks))
	const size = owner.length + timestamp.length

	return concat([
		encoder.encode('ID3'),
		[4, 0, 0, 0, 0, 0, size + 10],
		encoder.encode('PRIV'),
		[0, 0, 0, size, 0, 0],
		owner,
		timestamp,
		audio.frames,
	])
}

/** The video at position `index`: the segment without the packets of its audio. */
export function videoAt(index: number): Uint8Array<ArrayBuffer> {
	const bytes = segmentAt(index)

	const starts = Array.from(
		{ length: bytes.length / PACKET_BYTES },
		(_, packet) => packet * PACKET_BYTES,
	)

	return concat(
		starts
			.filter((start) => packetAt(bytes, start).pid !== audio.audioPid)
			.map((start) => bytes.subarray(start, start + PACKET_BYTES)),
	)
}

/** The segment with its PES timestamps moved to position `index`. */
export function segmentAt(index: number): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(segment)
	const ticks = ticksAt(index)

	for (let start = 0; start < bytes.length; start += PACKET_BYTES) {
		const { payload, startsPes } = packetAt(bytes, start)

		if (!startsPes) {
			continue
		}

		const flags = bits(bytes[payload + 7] ?? 0, 6, 2)

		if (flags >= 2) {
			shift(bytes, payload + 9, ticks)
		}

		if (flags === 3) {
			shift(bytes, payload + 14, ticks)
		}
	}

	return bytes
}
