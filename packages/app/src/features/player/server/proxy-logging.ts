import { invariant } from '@crutchcrew/invariant'

import { requestNumber } from './sabr-logging'

function upstreamError(cause: unknown) {
	const origin = cause instanceof Error && cause.cause instanceof Error ? cause.cause : cause
	const code = origin instanceof Error && 'code' in origin ? origin.code : null
	const name = cause instanceof Error ? cause.name : ''

	if (name === 'TimeoutError' || code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') {
		return { name: 'TimeoutError', code: 'timeout' }
	}

	if (code === 'ECONNRESET' || code === 'EPIPE') {
		return { name: 'Error', code: 'reset' }
	}

	if (name === 'AbortError' || code === 'ABORT_ERR') {
		return { name: 'AbortError', code: 'abort' }
	}

	return { name: 'Error', code: 'upstream' }
}

export function logUpstream(
	metadata: { target: URL; status: number; startedAt: number },
	cause?: unknown,
): void {
	const { target, status, startedAt } = metadata

	if (cause === undefined && status < 400) {
		return
	}

	const ms = Math.round(performance.now() - startedAt)
	const [first, second] = target.pathname.split('/').filter(Boolean)
	const path = first === 'api' && second ? `${first}/${second}` : first || 'root'
	const summary = { status, path, rn: requestNumber(target), ms }

	invariant.log(
		'[proxy]',
		JSON.stringify(cause === undefined ? summary : { ...summary, ...upstreamError(cause) }),
	)
}
