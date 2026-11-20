/** A stable unsigned 32-bit FNV-1a hash, to seed variation that must not change between renders. */
export function seedHash(value: string): number {
	let hash = 2_166_136_261

	for (const char of value) {
		// oxlint-disable-next-line eslint/no-bitwise -- FNV-1a is defined on 32-bit xor and multiply.
		hash ^= char.codePointAt(0) ?? 0
		hash = Math.imul(hash, 16_777_619)
	}

	// oxlint-disable-next-line eslint/no-bitwise -- Reinterprets the signed 32-bit result as unsigned.
	return hash >>> 0
}
