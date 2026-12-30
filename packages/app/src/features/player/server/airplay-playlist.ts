import { setImmediate as yieldToEventLoop } from 'node:timers/promises'

import { rewritePlaylist, type RewriteOptions } from './hls-rewrite'

const MIB = 1024 * 1024

const MAX_MASTER_BYTES = 2 * MIB

/*
 * A media playlist lists every segment of the video, each with its own signed URL of about 1.2 KB.
 * Measured 2026-12-28: 3 MB for 3 h 47 min, so about 11 MB for 12 hours.
 */
const MAX_MEDIA_BYTES = 16 * MIB

/** How much is rewritten before other requests get a turn: about 50 segments, 1 ms of signing. */
const SLICE_BYTES = 64 * 1024

/** A playlist up to this size, about 75 minutes of video, never waits for a slot. */
const SLOT_FREE_BYTES = MIB

/** For each fetch of a playlist, so waiting for a slot doesn't count. */
const TIMEOUT_MS = 30_000

export class PlaylistSizeError extends Error {
	public constructor(maxBytes: number) {
		super(`Playlist exceeds ${maxBytes} bytes`)
		this.name = 'PlaylistSizeError'
	}
}

/** Thrown when too many long playlists already wait for a slot; the route answers 429. */
export class PlaylistBusyError extends Error {
	public constructor() {
		super('Too many long playlists are waiting')
		this.name = 'PlaylistBusyError'
	}
}

type Release = () => void

export interface PlaylistSlots {
	/** Takes a free slot and returns the function that gives it back, or null when there is none. */
	take: () => Release | null
	/** Like `take`, but waits for a slot; rejects once `signal` aborts. */
	acquire: (signal: AbortSignal) => Promise<Release>
}

/** Bounds how many tasks run at once. The others wait in order, at most `maxWaiting` of them. */
export function createPlaylistSlots(concurrency: number, maxWaiting: number): PlaylistSlots {
	let active = 0
	const waiting = new Set<() => void>()

	function release(): void {
		const next = waiting.values().next()

		// The slot passes straight to the next waiter, so `active` stays at the limit.
		if (next.done === true) {
			active -= 1
		} else {
			waiting.delete(next.value)
			next.value()
		}
	}

	function take(): Release | null {
		if (active >= concurrency) {
			return null
		}

		active += 1

		return release
	}

	return {
		take,
		async acquire(signal) {
			signal.throwIfAborted()
			const free = take()

			if (free !== null) {
				return free
			}

			if (waiting.size >= maxWaiting) {
				throw new PlaylistBusyError()
			}

			await new Promise<void>((resolve, reject) => {
				function start(): void {
					signal.removeEventListener('abort', leave)
					resolve()
				}

				function leave(): void {
					waiting.delete(start)
					reject(new Error('The receiver left the queue'))
				}

				waiting.add(start)
				signal.addEventListener('abort', leave, { once: true })
			})

			return release
		},
	}
}

/*
 * One receiver asks for up to seven playlists at once, so its own start never waits. A waiting
 * playlist holds nothing: its download is dropped and starts again with the slot. Pausing it instead
 * would not bound memory, as Bun's `fetch` through a proxy buffers a body nobody reads.
 */
const slots = createPlaylistSlots(8, 64)

/** The decoded playlist in slices. Stopping early aborts the upstream request. */
async function* readSlices(
	response: Response,
	controller: AbortController,
	maxBytes: number,
): AsyncGenerator<string, void, undefined> {
	const reader = response.body?.getReader()

	if (reader === undefined) {
		return
	}

	const decoder = new TextDecoder()
	let size = 0
	let finished = false

	try {
		for (;;) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- count each chunk before reading more
			const { done, value } = await reader.read()

			if (done) {
				finished = true
				yield decoder.decode()

				return
			}

			size += value.byteLength

			if (size > maxBytes) {
				throw new PlaylistSizeError(maxBytes)
			}

			for (let start = 0; start < value.byteLength; start += SLICE_BYTES) {
				yield decoder.decode(value.subarray(start, start + SLICE_BYTES), { stream: true })
			}
		}
	} finally {
		if (!finished) {
			controller.abort()
			// oxlint-disable-next-line eslint/no-empty-function -- the stream may already have failed
			await reader.cancel().catch(() => {})
		}

		reader.releaseLock()
	}
}

export interface PlaylistJob {
	/** Fetches the playlist; rejects unless the upstream answers 200. */
	fetch: (signal: AbortSignal) => Promise<Response>
	/** Aborts when the receiver leaves. */
	receiver: AbortSignal
	options: RewriteOptions
}

/** The playlist from a new upstream request, in slices. */
async function* fetchSlices(
	{ fetch, receiver }: PlaylistJob,
	maxBytes: number,
): AsyncGenerator<string, void, undefined> {
	const controller = new AbortController()

	const response = await fetch(
		AbortSignal.any([receiver, AbortSignal.timeout(TIMEOUT_MS), controller.signal]),
	)

	yield* readSlices(response, controller, maxBytes)
}

async function rewriteMaster(job: PlaylistJob): Promise<string> {
	let text = ''

	for await (const slice of fetchSlices(job, MAX_MASTER_BYTES)) {
		text += slice
	}

	return rewritePlaylist(text, job.options)
}

/**
 * Media playlists are rewritten line by line, so neither the whole source nor one long task is
 * needed. Stops with null when the playlist is long and `takeSlot` finds no slot for it.
 */
async function rewriteMedia(
	job: PlaylistJob,
	takeSlot: () => boolean,
): Promise<Uint8Array[] | null> {
	const encoder = new TextEncoder()
	const parts: Uint8Array[] = []
	let partialLine = ''
	let size = 0

	for await (const slice of fetchSlices(job, MAX_MEDIA_BYTES)) {
		size += slice.length

		if (size > SLOT_FREE_BYTES && !takeSlot()) {
			return null
		}

		const end = slice.lastIndexOf('\n')

		if (end === -1) {
			partialLine += slice
		} else {
			const lines = partialLine + slice.slice(0, end)
			parts.push(encoder.encode(`${rewritePlaylist(lines, job.options)}\n`))
			partialLine = slice.slice(end + 1)
			await yieldToEventLoop()
		}
	}

	parts.push(encoder.encode(rewritePlaylist(partialLine, job.options)))

	return parts
}

async function rewriteMediaInTurn(job: PlaylistJob): Promise<Uint8Array[]> {
	let release: Release | null = null

	function takeSlot(): boolean {
		release ??= slots.take()

		return release !== null
	}

	try {
		for (;;) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- the second try starts once there is a slot
			const parts = await rewriteMedia(job, takeSlot)

			if (parts !== null) {
				return parts
			}

			// oxlint-disable-next-line eslint/no-await-in-loop -- the second try starts once there is a slot
			release = await slots.acquire(job.receiver)
		}
	} finally {
		release?.()
	}
}

/** The rewritten playlist, complete: a playlist that can't be rewritten rejects before any of it is sent. */
export async function rewriteUpstream(job: PlaylistJob): Promise<BodyInit> {
	if (job.options.kind === 'master') {
		const text = await rewriteMaster(job)

		return text
	}

	const parts = await rewriteMediaInTurn(job)

	return new ReadableStream({
		pull(stream) {
			const part = parts.shift()

			if (part === undefined) {
				stream.close()
			} else {
				stream.enqueue(part)
			}
		},
	})
}
