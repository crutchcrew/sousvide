import { logFailedSignIn, signIn, type AuthError, type UserRow } from '../auth'
import { checkLimits, clientIp, ipKey, signInAccountChecks, signInIpChecks } from '../limits'
import { PASSWORD_BUSY_RETRY_AFTER, PasswordBusyError } from '../password-work'
import { reserveSignInAttempt } from '../signin-backoff'

interface AttemptInput {
	username: string
	password: string
	request: Request
	clientAddress: string
	/** Form routes check the IP before reading a body. */
	ipChecked?: boolean
}

type AttemptResult =
	| { status: 'ok'; user: UserRow }
	| { status: 'invalid'; error: AuthError }
	| { status: 'limited'; retryAfter: number }
	/** The password queue is full; not a failed attempt, so it doesn't count toward the backoff. */
	| { status: 'busy'; retryAfter: number }

export function signInIpRetry(request: Request, clientAddress: string): number | null {
	return checkLimits(...signInIpChecks(clientIp(request, clientAddress)))
}

export async function attemptSignIn(input: AttemptInput): Promise<AttemptResult> {
	const { request, clientAddress } = input
	const rawIp = clientIp(request, clientAddress)
	const username = input.username.trim().toLowerCase().slice(0, 64)
	const retryAfter = input.ipChecked === true ? null : signInIpRetry(request, clientAddress)

	if (retryAfter !== null) {
		return { status: 'limited', retryAfter }
	}

	const accountRetry = checkLimits(...signInAccountChecks(rawIp, username))

	if (accountRetry !== null) {
		return { status: 'limited', retryAfter: accountRetry }
	}

	const attempt = reserveSignInAttempt(username, ipKey(rawIp))

	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- The backoff API returns a reservation or seconds.
	if (typeof attempt === 'number') {
		return { status: 'limited', retryAfter: attempt }
	}

	try {
		const user = await signIn(username, input.password)

		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- signIn returns a row or an error code.
		if (typeof user === 'string') {
			attempt.failure()
			logFailedSignIn(rawIp, username)

			return { status: 'invalid', error: user }
		}

		attempt.success()

		return { status: 'ok', user }
	} catch (error) {
		if (error instanceof PasswordBusyError) {
			return { status: 'busy', retryAfter: PASSWORD_BUSY_RETRY_AFTER }
		}

		throw error
	} finally {
		attempt.release()
	}
}
