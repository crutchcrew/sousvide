/**
 * How many bytes a UMP varint takes, read from its first byte. UMP's prefix-coded varint is
 * different from protobuf's varint.
 */
export function umpVarIntLength(first: number): number {
	const prefix = [128, 192, 224, 240].findIndex((limit) => first < limit)

	return prefix === -1 ? 5 : prefix + 1
}

/** Decodes one complete UMP varint, as googlevideo's `UmpReader` does. */
export function readUmpVarInt(bytes: Uint8Array): number {
	const [b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0] = bytes

	switch (umpVarIntLength(b0)) {
		case 1: {
			return b0
		}

		case 2: {
			return (b0 % 64) + b1 * 64
		}

		case 3: {
			return (b0 % 32) + b1 * 32 + b2 * 8192
		}

		case 4: {
			return (b0 % 16) + b1 * 16 + b2 * 4096 + b3 * 1_048_576
		}

		default: {
			// The four bytes after the 0xf0 prefix hold the value little-endian.
			return b1 + b2 * 256 + b3 * 65_536 + b4 * 16_777_216
		}
	}
}
