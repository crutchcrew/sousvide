import type { AstroCookies } from 'astro'

import { formString } from '#/server/auth'
import { clearSessionCookies } from '#/server/auth/session'
import { removeAvatar, setAvatar } from '#/server/avatar'
import { unhideAllVideos } from '#/server/hidden'
import { HttpError, readFormCapped } from '#/server/http'
import { BODY_LIMITS } from '#/server/limits'
import { PASSWORD_BUSY_RETRY_AFTER, PasswordBusyError } from '#/server/password-work'
import type { User } from '#/server/user'

import {
	changeAccountPassword,
	deleteOwnAccount,
	importAccountGravatar,
	updateProfile,
	type Limited,
} from './commands'
import { settingsTabHref, type SettingsTab } from './tabs'

/** The forms of the settings page, by the hidden `intent` field each one posts. */
const TAB_INTENTS = {
	profile: ['profile', 'avatar', 'avatar-remove'],
	security: ['password', 'delete'],
	hidden: ['unhide-videos'],
	appearance: [],
	player: [],
	data: [],
	recommendations: [],
} as const satisfies Record<SettingsTab, readonly string[]>

export type SettingsIntent = (typeof TAB_INTENTS)[SettingsTab][number]

/** A form rendered again where it stands, with what went wrong. */
export interface SettingsRender {
	status: number
	/** The form the problem belongs to; null when the post named none of this tab's forms. */
	intent: SettingsIntent | null
	error: string
	retryAfter?: number
	/** What was typed, to show again. A password never comes back. */
	values: Record<string, string>
}

export type SettingsFormResult = { redirect: string } | { render: SettingsRender }

interface Submission {
	request: Request
	cookies: AstroCookies
	clientAddress: string
	user: User
	sessionId: string | null
	tab: SettingsTab
}

type Handled = { redirect: string } | { refusal: Limited }

const MAX_FORM_BYTES = 4 * 1024

/* A picture and the few fields that travel with it; the picture itself is capped again when it is read. */
const MAX_AVATAR_FORM_BYTES = BODY_LIMITS.avatar + 16 * 1024

const AVATAR_TOO_LARGE = 'That picture is over 2 MB. Choose a smaller one'

const TOO_MANY_ATTEMPTS = 'Too many attempts. Wait a bit and try again'

const SERVER_BUSY = 'The server is busy. Try again in a moment'

/** Back to the tab, with the form that was saved named so the page can say so. */
function saved(tab: SettingsTab, intent?: SettingsIntent): Handled {
	const href = settingsTabHref(tab)

	return { redirect: intent === undefined ? href : `${href}?saved=${intent}` }
}

async function saveProfile(form: FormData, { user, tab }: Submission): Promise<Handled> {
	await updateProfile(user, {
		displayName: formString(form, 'displayName'),
		// A form without the field leaves the stored address alone.
		email: form.has('email') ? formString(form, 'email') : undefined,
	})

	return saved(tab, 'profile')
}

async function savePassword(form: FormData, submission: Submission): Promise<Handled> {
	const newPassword = formString(form, 'newPassword')

	if (newPassword !== formString(form, 'confirmPassword')) {
		throw new HttpError(400, 'PASSWORD_MISMATCH', 'The new passwords do not match')
	}

	const { request, clientAddress, user, sessionId, tab } = submission

	const refusal = await changeAccountPassword(
		user,
		{ currentPassword: formString(form, 'currentPassword'), newPassword },
		{ request, clientAddress, keepSessionId: sessionId },
	)

	return refusal === null ? saved(tab, 'password') : { refusal }
}

/* One intent, two forms: a picture to upload, or `source=gravatar` with the address to look up. */
async function saveAvatar(form: FormData, { user, tab }: Submission): Promise<Handled> {
	if (formString(form, 'source') === 'gravatar') {
		const imported = await importAccountGravatar(user, formString(form, 'email'))

		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- the command returns the URL or the wait.
		return typeof imported === 'string' ? saved(tab) : { refusal: imported }
	}

	// With script off the page has a second, empty file field next to the real one.
	const picture = form.getAll('picture').find((entry) => entry instanceof File && entry.size > 0)

	if (!(picture instanceof File)) {
		throw new HttpError(400, 'NO_PICTURE', 'Choose a picture first')
	}

	if (picture.size > BODY_LIMITS.avatar) {
		throw new HttpError(413, 'BODY_TOO_LARGE', AVATAR_TOO_LARGE)
	}

	await setAvatar(user.id, new Uint8Array(await picture.arrayBuffer()), 'upload')

	return saved(tab)
}

async function deleteAccount(form: FormData, submission: Submission): Promise<Handled> {
	const { request, cookies, clientAddress, user } = submission

	const refusal = await deleteOwnAccount(
		user,
		{ username: formString(form, 'username'), password: formString(form, 'password') },
		{ request, clientAddress },
	)

	if (refusal !== null) {
		return { refusal }
	}

	clearSessionCookies(cookies)

	return { redirect: '/?accountDeleted=1' }
}

const HANDLERS: Record<
	SettingsIntent,
	(form: FormData, submission: Submission) => Handled | Promise<Handled>
> = {
	profile: saveProfile,
	password: savePassword,
	avatar: saveAvatar,
	'avatar-remove': (_form, { user, tab }) => {
		removeAvatar(user.id)

		return saved(tab)
	},
	delete: deleteAccount,
	'unhide-videos': (_form, { user, tab }) => {
		unhideAllVideos(user.id)

		return saved(tab)
	},
}

/* The fields a refused form shows again: everything it posted as text, except passwords. */
function typedValues(form: FormData): Record<string, string> {
	return Object.fromEntries(
		[...form.entries()].flatMap(([name, value]) =>
			// oxlint-disable-next-line anti-slop/no-runtime-typeof -- a form entry is a string or a File.
			typeof value === 'string' && !name.toLowerCase().includes('password') ? [[name, value]] : [],
		),
	)
}

/**
 * Handles a form post of `/account[/<tab>]`. The hidden `intent` field names the form; each one
 * calls the command `/api/account/**` calls. A change that is stored redirects, so a reload never
 * posts it again; a refusal comes back as a render for the page to show next to the form, with what
 * was typed. The cross-site check stays in the middleware.
 */
export async function submitSettingsForm(submission: Submission): Promise<SettingsFormResult> {
	const { request, tab } = submission
	const hasAvatar = tab === 'profile'
	let form: FormData

	try {
		form = await readFormCapped(request, hasAvatar ? MAX_AVATAR_FORM_BYTES : MAX_FORM_BYTES)
	} catch (error) {
		if (error instanceof HttpError) {
			const message = error.status === 413 && hasAvatar ? AVATAR_TOO_LARGE : error.message

			return { render: { status: error.status, intent: null, error: message, values: {} } }
		}

		throw error
	}

	const posted = formString(form, 'intent')
	const intent = TAB_INTENTS[tab].find((candidate) => candidate === posted)

	if (intent === undefined) {
		return { render: { status: 400, intent: null, error: 'Unknown form', values: {} } }
	}

	const values = typedValues(form)

	try {
		const handled = await HANDLERS[intent](form, submission)

		if ('redirect' in handled) {
			return handled
		}

		const { retryAfter } = handled.refusal

		return { render: { status: 429, intent, error: TOO_MANY_ATTEMPTS, retryAfter, values } }
	} catch (error) {
		if (error instanceof HttpError) {
			return { render: { status: error.status, intent, error: error.message, values } }
		}

		// Too many password checks at once: the same wait the sign-in page asks for.
		if (error instanceof PasswordBusyError) {
			const retryAfter = PASSWORD_BUSY_RETRY_AFTER

			return { render: { status: 503, intent, error: SERVER_BUSY, retryAfter, values } }
		}

		throw error
	}
}
