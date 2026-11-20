import { type } from 'arktype'
import type { AstroCookies } from 'astro'

import type { SettingsFormResult } from '#/features/account/settings-form'
import { settingsTabHref } from '#/features/account/tabs'
import { playerPreferencesForm } from '#/features/player/preferences'
import { HttpError, readFormCapped } from '#/server/http'
import type { User } from '#/server/user'

import { savePreferences } from '../api/account/_save-preferences'

/* The Player tab's fields with every SponsorBlock category: well under a kilobyte. */
const MAX_FORM_BYTES = 4 * 1024

/* The controls come from the page's own markup, so a refusal means the post was edited by hand. */
const REFUSED = 'Check the choices and try again'

/**
 * Handles the Player tab's form post (`intent=player`), the path a browser without script takes;
 * with script the form sends the same fields to `PATCH /api/account/preferences`. Both save through
 * `savePreferences`. A checkbox posts a hidden 'false' before its 'true', and a slider's no-script
 * select comes after anything else of its name, so the last value of each name is the choice.
 */
export async function submitPlayerForm(
	request: Request,
	user: User,
	cookies: AstroCookies,
): Promise<SettingsFormResult> {
	let form: FormData

	try {
		form = await readFormCapped(request, MAX_FORM_BYTES)
	} catch (error) {
		if (error instanceof HttpError) {
			return { render: { status: error.status, intent: null, error: error.message, values: {} } }
		}

		throw error
	}

	const changes = playerPreferencesForm(Object.fromEntries(form))

	if (changes instanceof type.errors) {
		return { render: { status: 400, intent: null, error: REFUSED, values: {} } }
	}

	await savePreferences(user, changes, cookies)

	return { redirect: `${settingsTabHref('player')}?saved=player` }
}
