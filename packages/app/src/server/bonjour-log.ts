import { invariant } from '@crutchcrew/invariant'

import type { BonjourInstance } from './bonjour-transport'

/**
 * Logs each distinct message once, up to `limit` distinct messages. Messages can come from the
 * network, so they are shortened and stripped of control characters.
 */
export function limitedWarn(limit: number): (message: string) => void {
	const seen = new Set<string>()

	return (message) => {
		const clean = message.replaceAll(/\p{Cc}/gu, ' ').slice(0, 200)

		if (seen.has(clean) || seen.size >= limit) {
			return
		}

		seen.add(clean)
		invariant.warn(`[bonjour] ${clean}`)
	}
}

export function errorCode(error: NodeJS.ErrnoException): string {
	return error.code ?? error.message
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A catch clause hands over an unknown value.
export function asError(error: unknown): NodeJS.ErrnoException {
	return error instanceof Error ? error : new Error('unexpected transport error')
}

/** Logs why Bonjour could not start and returns an instance that never announced. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A catch clause hands over an unknown value.
export function unavailable(error: unknown): BonjourInstance {
	const failure = asError(error)

	invariant.warn(`[bonjour] not announcing: ${failure.code ?? failure.message}`)

	const ready = Promise.reject<string>(failure)
	ready.catch(() => null)

	return {
		ready,
		stop: async () => {
			/* The socket never opened. */
		},
	}
}
