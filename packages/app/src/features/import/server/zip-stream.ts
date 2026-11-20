import { Inflate } from 'fflate'

import { TakeoutFormatError } from './takeout'

/** Inflating this much input at a time bounds the output of one step to about 4 MB (deflate's 1032:1 limit). */
const INPUT_STEP = 4096

function invalid(): TakeoutFormatError {
	return new TakeoutFormatError('Invalid ZIP archive')
}

/**
 * Inflates a few kilobytes of input per pull, so the output waiting to be read stays small and the
 * entry never exists in memory as a whole. Output past the cap, or a length different from the
 * declared size, fails the stream.
 */
export function inflateStream(
	input: ReadableStream<Uint8Array>,
	entry: { name: string; size: number; cap: number },
): ReadableStream<Uint8Array> {
	const reader = input.getReader()
	const ready: Uint8Array[] = []
	let inflated = 0

	const inflater = new Inflate((chunk) => {
		inflated += chunk.length

		/* A header that declares less than the content holds fails at once, not at the cap. */
		if (inflated > Math.min(entry.size, entry.cap)) {
			throw entry.size > entry.cap
				? new TakeoutFormatError(`“${entry.name}” is too large to import`)
				: invalid()
		}

		ready.push(chunk)
	})

	/* The part of the last input chunk that hasn't been inflated yet. */
	let pending: Uint8Array = new Uint8Array(0)

	let finished = false

	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				while (ready.length === 0) {
					if (pending.length > 0) {
						inflater.push(pending.subarray(0, INPUT_STEP), false)
						pending = pending.subarray(INPUT_STEP)

						continue
					}

					if (finished) {
						controller.close()

						return
					}

					// oxlint-disable-next-line eslint/no-await-in-loop
					const { done, value } = await reader.read()

					if (done) {
						finished = true
						inflater.push(new Uint8Array(0), true)

						if (inflated !== entry.size) {
							throw invalid()
						}
					} else {
						pending = value
					}
				}

				controller.enqueue(ready.shift())
			} catch (error) {
				await reader.cancel().catch(() => null)
				controller.error(error instanceof TakeoutFormatError ? error : invalid())
			}
		},
		async cancel() {
			await reader.cancel()
		},
	})
}
