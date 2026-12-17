import { readUmpVarInt, umpVarIntLength } from '@sousvide/player/ump'
import { FormatInitializationMetadata, MediaHeader } from 'googlevideo/protos'

/** Tracks reply formats without retaining media, including formats the processor discards. */
export class SabrItagScanner {
	public readonly itags: number[] = []
	readonly #header = new Uint8Array(5)
	#headerLength = 0
	#type: number | undefined
	#remaining = 0
	#payload: Uint8Array | undefined
	#offset = 0
	#failed = false

	public push(chunk: Uint8Array): void {
		if (this.#failed) {
			return
		}

		try {
			this.#scan(chunk)
		} catch {
			// Instrumentation must never change response handling.
			this.#failed = true
			this.#payload = undefined
		}
	}

	#scan(chunk: Uint8Array): void {
		let offset = 0

		while (offset < chunk.length) {
			if (this.#remaining > 0) {
				const count = Math.min(this.#remaining, chunk.length - offset)
				this.#payload?.set(chunk.subarray(offset, offset + count), this.#offset)
				this.#offset += count
				this.#remaining -= count
				offset += count

				if (this.#remaining === 0) {
					this.#complete()
				}
			} else {
				this.#header[this.#headerLength] = chunk[offset]
				this.#headerLength += 1
				offset += 1
				const length = umpVarIntLength(this.#header[0])

				if (this.#headerLength === length) {
					this.#headerLength = 0
					this.#accept(readUmpVarInt(this.#header))
				}
			}
		}
	}

	#accept(value: number): void {
		if (this.#type === undefined) {
			this.#type = value

			return
		}

		this.#remaining = value
		this.#offset = 0
		this.#payload =
			value <= 4096 && (this.#type === 20 || this.#type === 42) ? new Uint8Array(value) : undefined

		if (value === 0) {
			this.#complete()
		}
	}

	#complete(): void {
		const payload = this.#payload
		const partType = this.#type
		this.#type = undefined
		this.#payload = undefined

		if (!payload || this.itags.length >= 10) {
			return
		}

		const header = partType === 20 ? MediaHeader.decode(payload) : undefined

		const itag = header
			? (header.formatId?.itag ?? header.itag)
			: FormatInitializationMetadata.decode(payload).formatId?.itag

		if (itag !== undefined && !this.itags.includes(itag)) {
			this.itags.push(itag)
		}
	}
}
