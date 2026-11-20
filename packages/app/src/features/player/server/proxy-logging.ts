import { invariant } from '@crutchcrew/invariant'

import { requestNumber } from './sabr-logging'

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Transport errors are narrowed at this logging boundary.
function upstreamError(error: unknown) {
	const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
	const code = cause instanceof Error && 'code' in cause ? cause.code : null
	const name = error instanceof Error ? error.name : ''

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
	// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Transport errors are narrowed before logging; no messages are emitted.
	error?: unknown,
): void {
	const { target, status, startedAt } = metadata

	if (error === undefined && status < 400) {
		return
	}

	const ms = Math.round(performance.now() - startedAt)
	const [first, second] = target.pathname.split('/').filter(Boolean)
	const path = first === 'api' && second ? `${first}/${second}` : first || 'root'
	const summary = { status, path, rn: requestNumber(target), ms }

	invariant.log(
		'[proxy]',
		JSON.stringify(error === undefined ? summary : { ...summary, ...upstreamError(error) }),
	)
}
