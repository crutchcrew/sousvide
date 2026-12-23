import { setImmediate as yieldToEventLoop } from 'node:timers/promises'

/** A piece of a file. Text is encoded piece by piece, so a piece must not end inside a character. */
export type Part = string | Uint8Array

/** A file in pieces, each made when it is asked for: usually a generator, async if it has to wait. */
export type Parts = Iterable<Part> | AsyncIterable<Part>

const encoder = new TextEncoder()

/** The pieces as bytes. */
export async function* encoded(parts: Parts): AsyncGenerator<Uint8Array, void> {
	for await (const part of parts) {
		yield part instanceof Uint8Array ? part : encoder.encode(part)
	}
}

/**
 * A file read and sent as the client takes it: memory holds one part, never the file. A client that
 * goes away ends the generator at its last `yield`, so its `finally` blocks run.
 */
export function streamParts(parts: Parts): ReadableStream<Uint8Array> {
	const source = encoded(parts)
	let cancelled = false

	return new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				await yieldToEventLoop()

				const { done, value } = await source.next()

				// The client may have left while the part was made: the stream takes nothing more.
				if (cancelled) {
					return
				}

				if (done === true) {
					controller.close()
				} else {
					controller.enqueue(value)
				}
			},
			async cancel() {
				cancelled = true
				await source.return()
			},
		},
		// Nothing is made before it is asked for: Astro answers HEAD with this route and drops the body unread.
		{ highWaterMark: 0 },
	)
}
