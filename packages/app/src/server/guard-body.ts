import { createInvariant, invariant, type Invariant } from '@crutchcrew/invariant'

export const rangeInvariant: Invariant = createInvariant(RangeError)

/**
 * Reads a request or response body up to `maxBytes`, returning the buffered bytes.
 * Throws a `RangeError` if the body exceeds the limit, so the caller can return a 400
 * without buffering an arbitrarily large payload — even without a content-length header.
 */
export async function readBounded(
	source: Pick<Request, 'body'>,
	maxBytes: number,
): Promise<Uint8Array> {
	const reader = source.body?.getReader()

	if (!reader) {
		return new Uint8Array(0)
	}

	const chunks: Uint8Array[] = []
	let total = 0

	try {
		// oxlint-disable-next-line typescript/no-unnecessary-condition
		while (true) {
			// oxlint-disable-next-line eslint/no-await-in-loop
			const { done, value } = await reader.read()

			if (done) {
				break
			}

			total += value.length
			rangeInvariant(!(total > maxBytes), 'body exceeds limit')
			chunks.push(value)
		}
	} finally {
		// oxlint-disable-next-line eslint/no-empty-function
		await reader.cancel().catch(() => {})
	}

	const out = new Uint8Array(total)
	let offset = 0

	for (const chunk of chunks) {
		out.set(chunk, offset)
		offset += chunk.length
	}

	return out
}

/**
 * Google closes connections mid-response now and then. Left alone, that error would blow up inside
 * the server's response writer; instead end the body early, which the player sees as a truncated
 * response (UMP is self-framing, and a length mismatch is a network error) and retries.
 */
export function guardBody(source: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
	const reader = source.getReader()
	let cancelled = false

	return new ReadableStream({
		async pull(controller) {
			try {
				const { done, value } = await reader.read()

				// The client may have gone away (the player aborts after every segment) while we waited.
				if (cancelled) {
					return
				}

				if (done) {
					controller.close()
				} else {
					controller.enqueue(value)
				}
			} catch (error) {
				if (cancelled) {
					return
				}

				invariant.warn(
					'[proxy] upstream ended early:',
					error instanceof Error ? error.message : error,
				)
				controller.close()
			}
		},
		async cancel(reason) {
			cancelled = true

			// oxlint-disable-next-line eslint/no-empty-function
			await reader.cancel(reason).catch(() => {})
		},
	})
}
