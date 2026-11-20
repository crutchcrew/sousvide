import { isValidEmail, normalizeEmail } from '#/lib/email'
import { formString } from '#/server/auth'
import { removeAvatar, setAvatar } from '#/server/avatar'
import { importGravatar, previewGravatar } from '#/server/gravatar'
import { HttpError } from '#/server/http'
import { BODY_LIMITS, LIMITS, rateLimit } from '#/server/limits'
import type { User } from '#/server/user'

import { unchanged, type StepContext, type StepResult, type WelcomeRender } from './welcome-types'

export const AVATAR_TOO_LARGE = 'That picture is over 2 MB. Choose a smaller one.'

/*
 * The avatar step.
 */

/** The picture the form carries: with script off the page has a second, empty file field next to the real one. */
function postedPicture(form: FormData): File | null {
	const picture = form.getAll('avatar').find((entry) => entry instanceof File && entry.size > 0)

	return picture instanceof File ? picture : null
}

async function uploadPicture(user: User, picture: File): Promise<StepResult> {
	if (picture.size > BODY_LIMITS.avatar) {
		return { render: { status: 422, fieldErrors: { avatar: AVATAR_TOO_LARGE } } }
	}

	try {
		await setAvatar(user.id, new Uint8Array(await picture.arrayBuffer()), 'upload')
	} catch (error) {
		// The server's own words say what to change: a picture that can't be read, or isn't an image.
		if (error instanceof HttpError && error.status === 400) {
			return { render: { status: 422, fieldErrors: { avatar: `${error.message}.` } } }
		}

		throw error
	}

	return { advance: 'saved' }
}

/** What Gravatar's answer means for the page; a failure that isn't Gravatar's is the server's own. */
function gravatarFailure(error: HttpError): StepResult {
	if (error.code === 'NO_GRAVATAR') {
		return { render: { gravatar: { status: 'none' } } }
	}

	return { render: { status: 502, gravatar: { status: 'error' } } }
}

/** The address of a Gravatar lookup, or the notice to show when it can't be used; the address is never kept. */
function gravatarAddress(input: string): { email: string } | { render: Partial<WelcomeRender> } {
	const email = normalizeEmail(input)

	if (email === null || !isValidEmail(email)) {
		return { render: { status: 422, gravatar: { status: 'invalid' } } }
	}

	return { email }
}

/** Takes a lookup's token; the budget is shared with the settings page's Gravatar import. */
function gravatarLimit(user: User): StepResult | null {
	const limit = rateLimit(`user:${user.id}:gravatar`, LIMITS.gravatarImport, `user:${user.id}`)

	return limit.allowed
		? null
		: { render: { status: 429, gravatar: { status: 'limited', retryAfter: limit.retryAfter } } }
}

async function lookUpGravatar(user: User, input: string): Promise<StepResult> {
	const address = gravatarAddress(input)

	if (!('email' in address)) {
		return address
	}

	const limited = gravatarLimit(user)

	if (limited !== null) {
		return limited
	}

	try {
		const image = await previewGravatar(address.email)

		return {
			render: {
				gravatar: {
					status: 'found',
					email: address.email,
					image: `data:image/webp;base64,${image.toBase64()}`,
				},
			},
		}
	} catch (error) {
		if (error instanceof HttpError) {
			return gravatarFailure(error)
		}

		throw error
	}
}

/* "Use photo" fetches the picture again: the page kept only the address, never the bytes. */
async function importFromGravatar(user: User, input: string): Promise<StepResult> {
	const address = gravatarAddress(input)

	if (!('email' in address)) {
		return address
	}

	const limited = gravatarLimit(user)

	if (limited !== null) {
		return limited
	}

	try {
		await importGravatar(user.id, address.email)
	} catch (error) {
		if (error instanceof HttpError) {
			return gravatarFailure(error)
		}

		throw error
	}

	return { stay: 'saved' }
}

export async function saveAvatar({
	form,
	user,
	previous,
	intent,
}: StepContext): Promise<StepResult> {
	if (intent === 'remove') {
		removeAvatar(user.id)

		return { stay: 'saved' }
	}

	if (intent === 'gravatar-lookup') {
		const looked = await lookUpGravatar(user, formString(form, 'email'))

		return looked
	}

	if (intent === 'gravatar-use') {
		const imported = await importFromGravatar(user, formString(form, 'gravatarEmail'))

		return imported
	}

	if (intent === 'gravatar-dismiss') {
		return { stay: null }
	}

	const picture = postedPicture(form)

	if (picture === null) {
		return unchanged(previous)
	}

	const uploaded = await uploadPicture(user, picture)

	return uploaded
}
