import { type } from 'arktype'

import { COLOR_SCHEMES } from '#/lib/appearance'
import { enumType } from '#/server/validation'

/** The appearance switcher sends `colorScheme` alone. */
export const appearancePreferenceFields = {
	colorScheme: enumType(COLOR_SCHEMES),
}

const booleanField = type('boolean')

/** The recommendation checkboxes of Settings → Recommendations. */
export const recommendationPreferenceFields = {
	recommendVods: booleanField,
	recommendLive: booleanField,
	recommendStations: booleanField,
	hideAiChannels: booleanField,
}

/** What the app remembers: the watch history, and where in a video the user left off. */
export const historyPreferenceFields = {
	watchHistory: booleanField,
	savePlayerPosition: booleanField,
}

/** The "Search suggestions" checkbox of Settings → Recommendations. */
export const searchPreferenceFields = {
	searchSuggestions: booleanField,
}

/** The "Hide watched" checkbox of the subscriptions feed. */
export const feedPreferenceFields = {
	hideWatched: booleanField,
}

/* The player allows these rates in its speed menu (`@sousvide/player`, `ui/controls/settings-menu.svelte`). */
const SPEEDS = new Set([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2])

const speedField = type('number').narrow(
	(rate, ctx) => SPEEDS.has(rate) || ctx.mustBe('a player speed'),
)

const CAPTION_LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u

const MAX_CAPTION_LANGUAGES = 8

/** The caption languages in order of preference; an empty array turns captions off. */
const captionsField = type('string[]')
	.atMostLength(MAX_CAPTION_LANGUAGES)
	.narrow(
		(languages, ctx) =>
			languages.every((language) => CAPTION_LANGUAGE.test(language)) ||
			ctx.mustBe('language codes such as "en" or "pt-BR"'),
	)

/** What the native app keeps on the account beside the web settings: playback speed, caption languages and the welcome flag. */
export const nativePreferenceFields = {
	speed: speedField,
	captions: captionsField,
	onboarded: booleanField,
}
