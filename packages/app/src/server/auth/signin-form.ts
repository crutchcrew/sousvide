import type { AstroCookies } from 'astro'

import { formString } from '../auth'
import { HttpError, readFormCapped } from '../http'
import { PASSWORD_BUSY_RETRY_AFTER } from '../password-work'
import { attemptSignIn, signInIpRetry } from './attempt'
import { safeNextPath } from './next-path'
import { startSession } from './session'

const MAX_SIGNIN_FORM_BYTES = 16 * 1024

export type SignInFormError =
	| 'INVALID_USERNAME_OR_PASSWORD'
	| 'RATE_LIMITED'
	| 'SERVER_BUSY'
	| 'BODY_TOO_LARGE'

export type SignInFormResult =
	| { ok: true; redirect: string }
	| {
			ok: false
			error: SignInFormError
			status: 401 | 413 | 429 | 503
			retryAfter?: number
			/** What the visitor typed, to show again; empty when the body was never read. */
			username: string
			/** Where the visitor was headed; null when the body was never read. */
			next: string | null
	  }

/**
 * Handles the sign-in form post for `/signin`, which renders its own failures. The caller (the page)
 * keeps the cross-site check in the middleware; the IP limit runs before the body is read, then the
 * body cap, then the per-username limits and backoff.
 */
export async function submitSignInForm(input: {
	request: Request
	cookies: AstroCookies
	clientAddress: string
}): Promise<SignInFormResult> {
	const { request, cookies, clientAddress } = input
	const ipRetryAfter = signInIpRetry(request, clientAddress)

	if (ipRetryAfter !== null) {
		return {
			ok: false,
			error: 'RATE_LIMITED',
			status: 429,
			retryAfter: ipRetryAfter,
			username: '',
			next: null,
		}
	}

	let form: FormData

	try {
		form = await readFormCapped(request, MAX_SIGNIN_FORM_BYTES)
	} catch (error) {
		if (error instanceof HttpError && error.status === 413) {
			return { ok: false, error: 'BODY_TOO_LARGE', status: 413, username: '', next: null }
		}

		throw error
	}

	const username = formString(form, 'username')
	const next = safeNextPath(formString(form, 'next'))

	const result = await attemptSignIn({
		username,
		password: formString(form, 'password'),
		request,
		clientAddress,
		ipChecked: true,
	})

	if (result.status === 'limited') {
		return {
			ok: false,
			error: 'RATE_LIMITED',
			status: 429,
			retryAfter: result.retryAfter,
			username,
			next,
		}
	}

	if (result.status === 'busy') {
		return {
			ok: false,
			error: 'SERVER_BUSY',
			status: 503,
			retryAfter: PASSWORD_BUSY_RETRY_AFTER,
			username,
			next,
		}
	}

	if (result.status === 'invalid') {
		return { ok: false, error: 'INVALID_USERNAME_OR_PASSWORD', status: 401, username, next }
	}

	await startSession(cookies, result.user.id, request.headers.get('user-agent'))

	// A welcome flow that was never finished or skipped starts again from its first step.
	if (!result.user.preferences.onboarded) {
		return {
			ok: true,
			redirect: next === '/' ? '/welcome' : `/welcome?next=${encodeURIComponent(next)}`,
		}
	}

	return { ok: true, redirect: next }
}
