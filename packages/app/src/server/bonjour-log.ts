import { invariant } from '@crutchcrew/invariant'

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
