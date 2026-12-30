import { type } from 'arktype'
import type { AstroCookies } from 'astro'

import {
	appearancePreferenceFields,
	feedPreferenceFields,
	historyPreferenceFields,
	nativePreferenceFields,
	recommendationPreferenceFields,
	searchPreferenceFields,
} from '#/features/account/preferences'
import { updatePreferences } from '#/features/account/server'
import { invalidateRecommendationPool } from '#/features/feed/server/feed'
import {
	playerPreferenceFields,
	postedSponsorBlockCategories,
	withoutSponsorBlockFields,
} from '#/features/player/preferences'
import { setAppearanceCookies } from '#/server/appearance'
import type { Preferences } from '#/server/db/schema/users'
import type { User } from '#/server/user'

/*
 * The "Player settings" page sends its fields together; the appearance switcher sends
 * `colorScheme` alone. Every key is optional and the stored preferences are merged, so one schema
 * serves both; an empty body is still a 400.
 */
export const preferencesBody = type({
	...playerPreferenceFields,
	...appearancePreferenceFields,
	...recommendationPreferenceFields,
	...historyPreferenceFields,
	...feedPreferenceFields,
	...searchPreferenceFields,
	...nativePreferenceFields,
})
	.partial()
	.onUndeclaredKey('delete')
	.narrow((form, ctx) => Object.keys(form).length > 0 || ctx.mustBe('at least one preference'))

export type PreferenceChanges = typeof preferencesBody.infer

/**
 * Merges validated changes into the stored preferences: the one command behind
 * `PATCH /api/account/preferences` and the Player tab's form post. It lives with the routes because
 * it spans three features (account stores, player names the SponsorBlock fields, feed owns the
 * pool) and a feature may not import another. `cookies` is null for a bearer caller, who never
 * reads or sets one.
 */
export async function savePreferences(
	user: User,
	changes: PreferenceChanges,
	cookies: AstroCookies | null,
): Promise<Preferences> {
	const posted = postedSponsorBlockCategories(changes, user.preferences.sponsorblockCategories)

	const preferences = await updatePreferences(user, (stored) => ({
		...withoutSponsorBlockFields(changes),
		...(Object.keys(posted).length > 0 && {
			sponsorblockCategories: { ...stored.sponsorblockCategories, ...posted },
		}),
	}))

	if (cookies !== null) {
		setAppearanceCookies(cookies, { scheme: changes.colorScheme })
	}

	/* The pool leaves out the AiSList channels' videos the user hid; turning that off needs them back. */
	if (changes.hideAiChannels !== undefined) {
		invalidateRecommendationPool(user.id)
	}

	return preferences
}
