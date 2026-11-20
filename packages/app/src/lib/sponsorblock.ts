/*
 * SponsorBlock vocabulary shared by the server (lookup and route), the settings page and the player.
 * Categories follow https://wiki.sponsor.ajay.app/w/Types; the ids are the API's own.
 */

export const SPONSORBLOCK_CATEGORIES = [
	'sponsor',
	'selfpromo',
	'interaction',
	'intro',
	'outro',
	'preview',
	'music_offtopic',
	'filler',
	'poi_highlight',
	'exclusive_access',
] as const

export type SponsorBlockCategory = (typeof SPONSORBLOCK_CATEGORIES)[number]

/** What a segment asks the player to do: skip it, mute it, label the whole video, or mark a point. */
export const SPONSORBLOCK_ACTIONS = ['skip', 'mute', 'full', 'poi'] as const

export type SponsorBlockAction = (typeof SPONSORBLOCK_ACTIONS)[number]

/** One viewer-flagged range, as our route serves it. Times are seconds. */
export interface SponsorBlockSegment {
	id: string
	category: SponsorBlockCategory
	action: SponsorBlockAction
	start: number
	end: number
}

/**
 * What a viewer turned on for a category. `segment` draws it on the seek bar; `button` shows the
 * on-video prompt when playback enters it. Both off leaves the category unused.
 */
export interface SponsorBlockCategoryChoice {
	segment: boolean
	button: boolean
}

export type SponsorBlockPreferences = Record<SponsorBlockCategory, SponsorBlockCategoryChoice>

interface CategoryInfo {
	label: string
	description: string
	defaultChoice: SponsorBlockCategoryChoice
}

/* Nothing is drawn by default: the prompt alone is on for the categories most viewers skip. */
const PROMPT: SponsorBlockCategoryChoice = { segment: false, button: true }

const OFF: SponsorBlockCategoryChoice = { segment: false, button: false }

export const SPONSORBLOCK_CATEGORY_INFO = {
	sponsor: {
		label: 'Sponsor',
		description: 'Paid promotion, paid referrals and direct advertisements.',
		defaultChoice: PROMPT,
	},
	selfpromo: {
		label: 'Self-promotion',
		description: 'Unpaid promotion of the creator’s own merchandise, products or other channels.',
		defaultChoice: OFF,
	},
	interaction: {
		label: 'Interaction reminder',
		description: 'Reminders to like, subscribe or follow along.',
		defaultChoice: OFF,
	},
	intro: {
		label: 'Intermission and intro',
		description: 'A section without real content, such as a title card or animation.',
		defaultChoice: PROMPT,
	},
	outro: {
		label: 'Endcards and credits',
		description: 'Credits or the closing screens that link to other videos.',
		defaultChoice: PROMPT,
	},
	preview: {
		label: 'Preview and recap',
		description: 'Clips of what is coming up, or a summary of earlier episodes.',
		defaultChoice: OFF,
	},
	music_offtopic: {
		label: 'Non-music section',
		description: 'In a music video, the parts that are not music.',
		defaultChoice: PROMPT,
	},
	filler: {
		label: 'Filler and tangents',
		description: 'Tangential scenes that are not needed to follow the video.',
		defaultChoice: OFF,
	},
	poi_highlight: {
		label: 'Highlight',
		description: 'The part most viewers came for.',
		defaultChoice: OFF,
	},
	exclusive_access: {
		label: 'Exclusive access',
		description: 'A video that shows a product, service or location it received for free.',
		defaultChoice: PROMPT,
	},
} as const satisfies Record<SponsorBlockCategory, CategoryInfo>

export function isSponsorBlockCategory(value: string): value is SponsorBlockCategory {
	return Object.hasOwn(SPONSORBLOCK_CATEGORY_INFO, value)
}

export function isSponsorBlockAction(value: string): value is SponsorBlockAction {
	return SPONSORBLOCK_ACTIONS.some((action) => action === value)
}

/** The stored shape: rows from before the two checkboxes hold the old behaviour strings instead. */
type StoredSponsorBlockPreferences = Partial<
	Record<SponsorBlockCategory, SponsorBlockCategoryChoice | string>
>

function isFlag(value: unknown): value is boolean {
	return value === true || value === false
}

function isCategoryChoice(value: unknown): value is SponsorBlockCategoryChoice {
	return (
		value instanceof Object &&
		'segment' in value &&
		isFlag(value.segment) &&
		'button' in value &&
		isFlag(value.button)
	)
}

/**
 * The stored per-category choices with a default for every category that is missing or not in the
 * current shape (the old single-behaviour strings included), so a category added later, a hand-edited
 * row or a row from before the two checkboxes never leaves a gap.
 */
export function resolveSponsorBlockPreferences(
	stored?: StoredSponsorBlockPreferences,
): SponsorBlockPreferences {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: every key is a category, and each value is its default or a stored choice checked by isCategoryChoice.
	return Object.fromEntries(
		SPONSORBLOCK_CATEGORIES.map((category) => {
			const choice = stored?.[category]

			return [
				category,
				isCategoryChoice(choice)
					? { segment: choice.segment, button: choice.button }
					: { ...SPONSORBLOCK_CATEGORY_INFO[category].defaultChoice },
			] as const
		}),
	) as SponsorBlockPreferences
}
