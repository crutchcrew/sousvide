import { parseInvitation } from '../../lib/invitation-code'
import { register, registrationState, type AuthError, type UserRow } from '../auth'
import { importGravatarInBackground } from '../gravatar'
import {
	checkInvitationAttempt,
	checkLimits,
	clientIp,
	clientKey,
	LIMITS,
	subjectGroup,
} from '../limits'
import { PASSWORD_BUSY_RETRY_AFTER, PasswordBusyError } from '../password-work'

export interface RegistrationInput {
	username: string
	password: string
	invitation: string
	displayName: string
	email: string
	/** Sent by the sign-up page, which must match the password; the app confirms on its own screen. */
	repeatPassword?: string
}

export type RegistrationResult =
	| { status: 'created'; user: UserRow }
	| { status: 'closed' }
	| { status: 'invalid'; error: AuthError }
	| { status: 'limited'; retryAfter: number }
	/** The password queue is full; try again in a moment. */
	| { status: 'busy'; retryAfter: number }

interface Client {
	request: Request
	clientAddress: string
}

/**
 * Registers an account for the sign-up page and the app alike: the per-IP limit, the invitation
 * gate's buckets on an invite-only instance, then the password work that can find the queue full.
 */
export async function registerAccount(
	input: RegistrationInput,
	{ request, clientAddress }: Client,
): Promise<RegistrationResult> {
	const retryAfter = checkLimits([
		`ip:${clientKey(request, clientAddress)}:register`,
		LIMITS.register,
		subjectGroup(null, request, clientAddress),
	])

	if (retryAfter !== null) {
		return { status: 'limited', retryAfter }
	}

	/* An invite-only instance spends one try from the gate's buckets on every registration that offers a code. */
	if (registrationState() === 'invite') {
		const inviteRetryAfter = checkInvitationAttempt(
			clientIp(request, clientAddress),
			parseInvitation(input.invitation),
		)

		if (inviteRetryAfter !== null) {
			return { status: 'limited', retryAfter: inviteRetryAfter }
		}
	}

	try {
		const user = await register(input.username, input.password, {
			inviteCode: input.invitation,
			displayName: input.displayName,
			email: input.email,
			repeatPassword: input.repeatPassword,
		})

		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- register returns a row or an error code.
		if (typeof user === 'string') {
			return user === 'REGISTRATION_CLOSED'
				? { status: 'closed' }
				: { status: 'invalid', error: user }
		}

		/* The row is committed once register() returns, so the import can't race the insert. */
		if (user.email !== null) {
			importGravatarInBackground(user.id, user.email)
		}

		return { status: 'created', user }
	} catch (error) {
		if (error instanceof PasswordBusyError) {
			return { status: 'busy', retryAfter: PASSWORD_BUSY_RETRY_AFTER }
		}

		throw error
	}
}
