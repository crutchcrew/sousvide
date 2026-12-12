import { CryptoHasher } from 'bun'

/** Compare secrets without exposing their content or length through timing. */
export function constantTimeEqual(a: string, b: string): boolean {
	const left = new CryptoHasher('sha256').update(a).digest()
	const right = new CryptoHasher('sha256').update(b).digest()
	let difference = 0

	for (const [index, byte] of left.entries()) {
		// oxlint-disable-next-line eslint/no-bitwise -- XOR/OR over every byte keeps the comparison constant-time
		difference |= byte ^ (right[index] ?? 0)
	}

	return difference === 0
}
