/*
 * A ten-minute black video without sound, made up as the player asks for it: what an offline page
 * needs to really play. The player doesn't save a position before its stream has started.
 */
import { Buffer } from 'node:buffer'

import type { BrowserContext } from '@playwright/test'

const DURATION_SECS = 600

const SEGMENT_SECS = 10

const FRAME_MS = 200

/** A black VP8 key frame, 256 by 144. */
const BLACK = Buffer.from(
	'8AoAnQEqAAGQAD9xuNlltK8rpyBIApAuCWlu4XaxG0AT2vRVwgyCGqpNdtouEGQQ1VJrttFwgyCGqpNdtouEGQQ1VJrttFwgyCGqpNdtouEGQQ1VJrttFwgyCGqpNdAAAP7/WjwAAAAAAAAA',
	'base64',
)

const MEDIA = '/offline-media/'

/** `value` as `size` big-endian bytes. */
function bytes(value: number, size: number): number[] {
	return Array.from(
		{ length: size },
		(_, index) => Math.floor(value / 256 ** (size - 1 - index)) % 256,
	)
}

function text(value: string): number[] {
	return [...new TextEncoder().encode(value)]
}

/** A WebM element: its id, its size in four bytes, and what it holds. */
function element(id: number[], ...content: number[][]): number[] {
	const data = content.flat()

	return [...id, ...bytes(0x10_00_00_00 + data.length, 4), ...data]
}

/** The header, and a segment of unknown size that the clusters follow in. */
function initialization(): number[] {
	const header = element(
		[0x1a, 0x45, 0xdf, 0xa3],
		element([0x42, 0x82], text('webm')),
		element([0x42, 0x87], [4]),
		element([0x42, 0x85], [2]),
	)

	const segment = [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]
	/* Times are in milliseconds. */
	const scale = element([0x2a, 0xd7, 0xb1], bytes(1_000_000, 4))
	const codec = element([0x86], text('V_VP8'))
	const width = element([0xb0], bytes(256, 2))
	const height = element([0xba], bytes(144, 2))

	const track = element(
		[0xae],
		element([0xd7], [1]),
		element([0x73, 0xc5], [1]),
		element([0x83], [1]),
		codec,
		element([0xe0], width, height),
	)

	return [
		...header,
		...segment,
		...element([0x15, 0x49, 0xa9, 0x66], scale),
		...element([0x16, 0x54, 0xae, 0x6b], track),
	]
}

/** The cluster of the segment that starts at `start` milliseconds. */
function cluster(start: number): number[] {
	const frames = Array.from({ length: (SEGMENT_SECS * 1000) / FRAME_MS }, (_, index) =>
		element([0xa3], [0x81, ...bytes(index * FRAME_MS, 2), 0x80, ...BLACK]),
	)

	return element([0x1f, 0x43, 0xb6, 0x75], element([0xe7], bytes(start, 4)), ...frames)
}

/** The stream's manifest, for media under `origin`. */
export function blackManifest(origin: string): string {
	return `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-live:2011" type="static" mediaPresentationDuration="PT${DURATION_SECS}S" minBufferTime="PT2S">
<Period><AdaptationSet contentType="video" mimeType="video/webm" codecs="vp8">
<SegmentTemplate timescale="1" duration="${SEGMENT_SECS}" startNumber="0" initialization="${origin}${MEDIA}init" media="${origin}${MEDIA}$Number$"/>
<Representation id="1" bandwidth="8000" width="256" height="144" frameRate="5"/>
</AdaptationSet></Period></MPD>`
}

/** The media the manifest names, by the last part of its path. */
export function blackMedia(name: string): Uint8Array<ArrayBuffer> {
	return new Uint8Array(
		name === 'init' ? initialization() : cluster(Number(name) * SEGMENT_SECS * 1000),
	)
}

/** Has every player of `context` play the stream, whichever video it asks for, over any of `sources`. */
export async function playBlack(
	context: BrowserContext,
	origin: string,
	sources = ['dash'],
): Promise<void> {
	await context.route(/\/api\/watch\/[^/]+\?parts=playback/u, async (route) => {
		const videoId = new URL(route.request().url()).pathname.split('/').at(-1)

		await route.fulfill({
			json: {
				playback: {
					videoId,
					mode: 'direct',
					protocol: 'dash',
					sources,
					manifest: { kind: 'mpd', mpd: blackManifest(origin) },
					durationSecs: DURATION_SECS,
					live: null,
					drm: null,
					airplay: null,
					sabr: null,
					poToken: null,
					poTokenMinted: false,
					progressive: null,
				},
				segments: [],
				pending: [],
				errors: {},
			},
		})
	})
	await context.route(`**${MEDIA}*`, async (route) => {
		const name = new URL(route.request().url()).pathname.split('/').at(-1) ?? ''

		await route.fulfill({ contentType: 'video/webm', body: Buffer.from(blackMedia(name)) })
	})
}
