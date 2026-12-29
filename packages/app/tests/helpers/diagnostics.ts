import type { Mock } from 'bun:test'

import { diagnosticBatch } from '#/features/player/diagnostics'

export async function uploaded(
	fetchSpy: Mock<typeof fetch>,
): Promise<typeof diagnosticBatch.infer> {
	const body = fetchSpy.mock.calls.at(-1)?.[1]?.body

	if (!(body instanceof Blob)) {
		throw new TypeError('Expected JSON Blob')
	}

	return diagnosticBatch.assert(JSON.parse(await body.text()))
}
