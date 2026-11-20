import type { AstroCookies } from 'astro'

import { parseInvitation } from '../../lib/invitation-code'
import { formString, registrationState } from '../auth'
import { HttpError, readFormCapped } from '../http'
import { inviteHashes, inviteKeys, isInviteRedeemable } from '../invites'
import { checkInvitationAttempt, clientIp } from '../limits'
import { safeNextPath } from './next-path'
import { registerAccount } from './register'
import { startSession } from './session'

const MAX_SIGNUP_FORM_BYTES = 16 * 1024

/** A pasted link is longer than a code; nothing longer than this is one. */
const MAX_INVITATION_LENGTH = 2048

/** What `/signup` shows for a post it did not redirect. */
export interface SignUpRender {
	status: 200 | 413 | 422 | 429 | 503
	/** The invitation gate of an invite-only instance, or the username and password form. */
	phase: 'gate' | 'register'
	/** The code the gate accepted. It travels to the registration post in a hidden field, never in a URL. */
	invitation: string
	/** A code from `SIGNUP_ERRORS` (lib/signup-errors.ts), or null when nothing went wrong. */
	error: string | null
	retryAfter?: number
	/** What the visitor typed, to show again; the passwords never come back. */
	username: string
	/** Where the visitor was headed; null when the body was never read. */
	next: string | null
}

export type SignUpFormResult = { redirect: string } | { render: SignUpRender }

interface Client {
	request: Request
	clientAddress: string
}

/**
 * The `invitation` intent: does this code open registration? It only reads, so a code that passes
 * is still unused for the registration that follows. Invalid, used, expired and malformed input all
 * get the same answer, so it never says which codes exist. Tries are rate limited with the same
 * buckets as invite registration (`checkInvitationAttempt`).
 */
async function checkInvitation(
	form: FormData,
	{ request, clientAddress }: Client,
): Promise<Pick<SignUpRender, 'status' | 'phase' | 'invitation' | 'error' | 'retryAfter'>> {
	const code = formString(form, 'code')
	const invitation = code.length > MAX_INVITATION_LENGTH ? null : parseInvitation(code)
	const retryAfter = checkInvitationAttempt(clientIp(request, clientAddress), invitation)

	if (retryAfter !== null) {
		return { status: 429, phase: 'gate', invitation: '', error: 'RATE_LIMITED', retryAfter }
	}

	if (invitation === null || !isInviteRedeemable(inviteHashes(invitation, await inviteKeys()))) {
		return { status: 422, phase: 'gate', invitation: '', error: 'INVITE_INVALID' }
	}

	return { status: 200, phase: 'register', invitation: code, error: null }
}

/**
 * Handles the form posts of `/signup`, which renders its own failures: the `invitation` intent of
 * an invite-only instance's first screen, and the registration itself. The cross-site check stays
 * in the middleware. Registration goes through `registerAccount`, as `POST /api/auth/register`
 * does, so the page and the app share every limit, the invitation gate and the password policy.
 * Only a created account redirects, so a reload never registers twice.
 */
export async function submitSignUpForm(
	input: Client & { cookies: AstroCookies },
): Promise<SignUpFormResult> {
	const { request, cookies, clientAddress } = input
	const invited = registrationState() === 'invite'
	const blank = { invitation: '', username: '', next: null }
	let form: FormData

	try {
		form = await readFormCapped(request, MAX_SIGNUP_FORM_BYTES)
	} catch (error) {
		if (error instanceof HttpError && error.status === 413) {
			const phase = invited ? 'gate' : 'register'

			return { render: { ...blank, status: 413, phase, error: 'BODY_TOO_LARGE' } }
		}

		throw error
	}

	const next = safeNextPath(formString(form, 'next'))
	const username = formString(form, 'username')

	if (invited && formString(form, 'intent') === 'invitation') {
		return { render: { username, next, ...(await checkInvitation(form, input)) } }
	}

	const invitation = formString(form, 'invitation')

	const result = await registerAccount(
		{
			username,
			password: formString(form, 'password'),
			invitation,
			displayName: formString(form, 'displayName'),
			email: formString(form, 'email'),
			repeatPassword: form.has('repeatPassword') ? formString(form, 'repeatPassword') : undefined,
		},
		{ request, clientAddress },
	)

	const refused = { phase: 'register', invitation, username, next } as const

	switch (result.status) {
		case 'limited': {
			const { retryAfter } = result

			return { render: { ...refused, status: 429, error: 'RATE_LIMITED', retryAfter } }
		}

		case 'busy': {
			const { retryAfter } = result

			return { render: { ...refused, status: 503, error: 'SERVER_BUSY', retryAfter } }
		}

		case 'closed': {
			return { render: { ...refused, status: 422, error: 'REGISTRATION_CLOSED' } }
		}

		case 'invalid': {
			// The code was used or expired since the gate checked it: back to the gate, without it.
			return result.error === 'INVITE_INVALID' && invited
				? {
						render: { ...refused, status: 422, phase: 'gate', invitation: '', error: result.error },
					}
				: { render: { ...refused, status: 422, error: result.error } }
		}

		case 'created': {
			await startSession(cookies, result.user.id, request.headers.get('user-agent'))

			return { redirect: next === '/' ? '/welcome' : `/welcome?next=${encodeURIComponent(next)}` }
		}

		default: {
			throw new Error('Unhandled registration status')
		}
	}
}
