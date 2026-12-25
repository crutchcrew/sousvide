import { type } from 'arktype'

import { MINIMUM_QUALITIES, QUALITY_PREFERENCES } from '#/features/player/shared/preferences'
import {
	SPONSORBLOCK_CATEGORIES,
	type SponsorBlockCategory,
	type SponsorBlockCategoryChoice,
	type SponsorBlockPreferences,
} from '#/lib/sponsorblock'
import { enumType } from '#/server/validation'

/* A form posts the strings 'true' and 'false'; a JSON body posts real booleans. */
const booleanField = type("'true' | 'false' | boolean").pipe(
	(value) => value === true || value === 'true',
)

/*
 * The SponsorBlock choices post as two fields per category (`sponsorblock_<category>_segment` and
 * `_button`, each 'true' | 'false'); form data is flat. `postedSponsorBlockCategories` reads them back
 * as a map; `withoutSponsorBlockFields` drops the flat keys.
 */
const sponsorBlockFields = {
	'sponsorblock?': booleanField,
	'sponsorblockSegmentsOnHover?': booleanField,
	'sponsorblock_sponsor_segment?': booleanField,
	'sponsorblock_sponsor_button?': booleanField,
	'sponsorblock_selfpromo_segment?': booleanField,
	'sponsorblock_selfpromo_button?': booleanField,
	'sponsorblock_interaction_segment?': booleanField,
	'sponsorblock_interaction_button?': booleanField,
	'sponsorblock_intro_segment?': booleanField,
	'sponsorblock_intro_button?': booleanField,
	'sponsorblock_outro_segment?': booleanField,
	'sponsorblock_outro_button?': booleanField,
	'sponsorblock_preview_segment?': booleanField,
	'sponsorblock_preview_button?': booleanField,
	'sponsorblock_music_offtopic_segment?': booleanField,
	'sponsorblock_music_offtopic_button?': booleanField,
	'sponsorblock_filler_segment?': booleanField,
	'sponsorblock_filler_button?': booleanField,
	'sponsorblock_poi_highlight_segment?': booleanField,
	'sponsorblock_poi_highlight_button?': booleanField,
	'sponsorblock_exclusive_access_segment?': booleanField,
	'sponsorblock_exclusive_access_button?': booleanField,
}

type SponsorBlockFieldName =
	`sponsorblock_${SponsorBlockCategory}_${keyof SponsorBlockCategoryChoice}`

/** The "Player settings" fields; `/api/account/preferences` merges them with the appearance fields. */
export const playerPreferenceFields = {
	'playbackDiagnostics?': booleanField,
	'autoplay?': booleanField,
	'keyboardShortcuts?': booleanField,
	'showDislikes?': booleanField,
	'dearrowTitles?': booleanField,
	'dearrowThumbnails?': booleanField,
	'dearrowCasual?': booleanField,
	...sponsorBlockFields,
	seekStep: type('unknown')
		.pipe(Number)
		.to(type('number.integer').atLeast(5).atMost(60).divisibleBy(5)),
	quality: enumType(QUALITY_PREFERENCES),
	cellularQuality: enumType(QUALITY_PREFERENCES),
	minimumQuality: enumType(MINIMUM_QUALITIES),
}

/** Validation of the whole "Player settings" form. */
export const playerPreferencesForm = type(playerPreferenceFields).onUndeclaredKey('delete')

/**
 * The categories a validated form posted a choice for. A category with only one of its two fields
 * posted keeps the other from `current`, so a partial post changes just what it names.
 */
export function postedSponsorBlockCategories(
	form: Partial<Record<SponsorBlockFieldName, boolean>>,
	current: SponsorBlockPreferences,
): Partial<SponsorBlockPreferences> {
	return Object.fromEntries(
		SPONSORBLOCK_CATEGORIES.flatMap((category) => {
			const segment = form[`sponsorblock_${category}_segment`]
			const button = form[`sponsorblock_${category}_button`]

			return segment === undefined && button === undefined
				? []
				: [
						[
							category,
							{
								segment: segment ?? current[category].segment,
								button: button ?? current[category].button,
							},
						],
					]
		}),
	)
}

/** The form without the flat per-category fields, which `postedSponsorBlockCategories` folds into one preference. */
export function withoutSponsorBlockFields<Form extends object>(
	form: Form,
): Omit<Form, SponsorBlockFieldName> {
	const kept = Object.fromEntries(
		Object.entries(form).filter(([key]) => !key.startsWith('sponsorblock_')),
	)

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: only the sponsorblock_<category> keys were filtered out.
	return kept as Omit<Form, SponsorBlockFieldName>
}
