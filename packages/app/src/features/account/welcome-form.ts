import { type } from 'arktype'

import { QUALITY_PREFERENCES } from '#/lib/quality-preferences'
import { stepAfter, stepUrl, type StepId, type StepOutcome } from '#/lib/welcome-steps'
import { formString } from '#/server/auth'
import { config } from '#/server/config'
import type { Preferences } from '#/server/db/schema/users'
import { HttpError, readFormCapped } from '#/server/http'
import { BODY_LIMITS } from '#/server/limits'
import { normalizeDisplayName, type User } from '#/server/user'
import { enumType } from '#/server/validation'

import { getOnboardingProgress, recordStepOutcome } from './onboarding'
import { setPreferences, setProfile } from './server'
import { AVATAR_TOO_LARGE, saveAvatar } from './welcome-avatar-form'
import { unchanged, type StepContext, type StepResult, type WelcomeRender } from './welcome-types'

const MAX_FORM_BYTES = 4 * 1024

/* A picture and the few fields that travel with it; the picture itself is capped again when it is read. */
const MAX_AVATAR_FORM_BYTES = BODY_LIMITS.avatar + 16 * 1024

export const NAME_ERROR = 'Enter a name of 1–50 characters without control characters.'

export type WelcomeFormResult = { redirect: string } | { render: WelcomeRender }

/** Every change already holds in the stored preferences. */
function changesNothing(stored: Preferences, changes: Partial<Preferences>): boolean {
	return Object.entries(changes).every(([key, value]) =>
		Object.is(Object.entries(stored).find(([name]) => name === key)?.[1], value),
	)
}

async function saveName({ form, user, previous }: StepContext): Promise<StepResult> {
	const input = formString(form, 'displayName')
	const displayName = input.trim() === '' ? null : normalizeDisplayName(input)

	if (displayName === null && input.trim() !== '') {
		return {
			render: {
				status: 422,
				fieldErrors: { displayName: NAME_ERROR },
				values: { displayName: input },
			},
		}
	}

	if (displayName === user.displayName) {
		return unchanged(previous)
	}

	// The address is left as stored: this step edits the name alone.
	await setProfile(user.id, displayName, user.email)

	return { advance: 'saved' }
}

/* The same rules as the player settings form (`playerPreferenceFields`), which a feature can't import from another. */
const playerForm = type({
	quality: enumType(QUALITY_PREFERENCES),
	seekStep: type('unknown')
		.pipe(Number)
		.to(type('number.integer').atLeast(5).atMost(60).divisibleBy(5)),
})

/* A form of controls the page's own markup produces: a refusal means the post was edited by hand. */
const REFUSED: StepResult = {
	render: { status: 422, message: 'Check the choices and try again.' },
}

async function savePlayer({ form, user }: StepContext): Promise<StepResult> {
	// With script off the page offers a select next to the slider's hidden field; the select comes last.
	const posted = playerForm({
		quality: formString(form, 'quality'),
		seekStep: form.getAll('seekStep').at(-1),
	})

	if (posted instanceof type.errors) {
		return REFUSED
	}

	const changes = {
		...posted,
		// An unchecked box is absent from the post; without SponsorBlock on the instance it isn't offered at all.
		...(config.sponsorblockUrl !== '' && { sponsorblock: form.has('sponsorblock') }),
	}

	// The primary button accepts the settings shown, so it counts as saved even with nothing to store.
	if (!changesNothing(user.preferences, changes)) {
		await setPreferences(user, changes)
	}

	return { advance: 'saved' }
}

async function saveRecommendations({ form, user }: StepContext): Promise<StepResult> {
	const watchHistory = form.has('watchHistory')

	const changes = {
		recommendLive: form.has('recommendLive'),
		recommendVods: form.has('recommendVods'),
		recommendStations: form.has('recommendStations'),
		watchHistory,
		// Turned off along with history, so the page doesn't post it then: the stored choice stays.
		savePlayerPosition: watchHistory
			? form.has('savePlayerPosition')
			: user.preferences.savePlayerPosition,
	}

	// The primary button accepts the settings shown, so it counts as saved even with nothing to store.
	if (!changesNothing(user.preferences, changes)) {
		await setPreferences(user, changes)
	}

	return { advance: 'saved' }
}

/* The importer saves through its own requests; the page says in a hidden field whether one finished. */
function saveImport({ form, previous }: StepContext): StepResult {
	return formString(form, 'imported') === 'true' ? { advance: 'saved' } : unchanged(previous)
}

const STEP_HANDLERS: Partial<
	Record<StepId, (context: StepContext) => StepResult | Promise<StepResult>>
> = {
	name: saveName,
	avatar: saveAvatar,
	import: saveImport,
	player: savePlayer,
	recommendations: saveRecommendations,
}

/** Records the outcome and returns where to go: the next step, or the summary after the last one. */
async function advance(
	user: User,
	destination: { step: StepId; outcome: StepOutcome; next: string },
) {
	const { step, outcome, next } = destination
	recordStepOutcome(user.id, { step, outcome })
	const after = stepAfter(step)

	if (after !== null) {
		return stepUrl(after, next)
	}

	// Finishing the last step is what ends the flow for good.
	await setPreferences(user, { onboarded: true })

	return stepUrl('done', next)
}

function render(partial: Partial<WelcomeRender>): WelcomeFormResult {
	return {
		render: {
			status: 200,
			fieldErrors: {},
			message: null,
			values: {},
			gravatar: { status: 'idle' },
			...partial,
		},
	}
}

/**
 * Handles a step's form post for `/welcome/<step>`. `intent` says which button was pressed:
 * `skip` leaves what is stored alone, `dismiss` ("Skip setup") ends the flow at once, and anything
 * else belongs to the step (its save, or the avatar step's Gravatar and remove buttons). A problem
 * with the posted values comes back as a render for the page to show in place; every change that
 * is stored redirects, so a reload never resubmits the form.
 */
export async function submitWelcomeStep(input: {
	request: Request
	user: User
	step: StepId
	next: string
}): Promise<WelcomeFormResult> {
	const { request, user, step, next } = input
	let form: FormData

	try {
		form = await readFormCapped(request, step === 'avatar' ? MAX_AVATAR_FORM_BYTES : MAX_FORM_BYTES)
	} catch (error) {
		if (error instanceof HttpError && error.status === 413) {
			return render({
				status: 413,
				message:
					step === 'avatar'
						? AVATAR_TOO_LARGE
						: 'That was too much to send at once. Try again with less.',
			})
		}

		throw error
	}

	const intent = formString(form, 'intent')

	if (intent === 'dismiss') {
		await setPreferences(user, { onboarded: true })

		return { redirect: next }
	}

	const previous = getOnboardingProgress(user.id).outcomes[step]

	if (intent === 'skip') {
		return { redirect: await advance(user, { step, outcome: previous ?? 'skipped', next }) }
	}

	const result =
		(await STEP_HANDLERS[step]?.({ form, user, step, next, intent, previous })) ??
		unchanged(previous)

	if ('render' in result) {
		return render(result.render)
	}

	if ('stay' in result) {
		if (result.stay !== null) {
			recordStepOutcome(user.id, { step, outcome: result.stay })
		}

		return { redirect: stepUrl(step, next) }
	}

	return { redirect: await advance(user, { step, outcome: result.advance, next }) }
}
