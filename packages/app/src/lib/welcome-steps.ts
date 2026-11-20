/*
 * The steps of the first-sign-in flow (`/welcome/<id>`): their order and what each says about
 * itself. Shared by the page, the progress store and the schema's column type.
 */

export const STEPS = [
	{
		id: 'name',
		title: 'Display name',
		heading: 'Welcome. What should we call you?',
		description: 'Shown instead of your username. Leave it blank to use your username.',
	},
	{
		id: 'avatar',
		title: 'Avatar',
		heading: 'Add a picture',
		description: 'Without one, your initials are shown.',
	},
	{
		id: 'import',
		title: 'Import',
		heading: 'Bring your subscriptions',
		description:
			'A one-time copy from another app. Nothing is synced back to YouTube or to that app.',
	},
	{
		id: 'player',
		title: 'Player',
		heading: 'Playback defaults',
		description: 'Choose your default video quality and controls.',
	},
	{
		id: 'recommendations',
		title: 'Recommendations',
		heading: 'Recommendations and history',
		description: 'Choose what shows up on your home feed, and what sousvide remembers.',
	},
] as const

export type StepId = (typeof STEPS)[number]['id']

/** What happened to a step the user has moved past: saved to the account, or skipped. */
export type StepOutcome = 'saved' | 'skipped'

export function isStepId(value: string | null | undefined): value is StepId {
	return STEPS.some((step) => step.id === value)
}

/** The page a step lives at. `next` rides along on every address of the flow so it survives each hop. */
export function stepUrl(step: StepId | 'done', next: string): string {
	const path = `/welcome/${step}`

	return next === '/' ? path : `${path}?next=${encodeURIComponent(next)}`
}

/** The step after `step`, or null after the last one. */
export function stepAfter(step: StepId): StepId | null {
	const index = STEPS.findIndex(({ id }) => id === step)

	return STEPS[index + 1]?.id ?? null
}

/** The step before `step`, or null before the first one. */
export function stepBefore(step: StepId): StepId | null {
	const index = STEPS.findIndex(({ id }) => id === step)

	return STEPS[index - 1]?.id ?? null
}

export type StepOutcomes = Partial<Record<StepId, StepOutcome>>

/** How the progress rail and bar show a step: its outcome, `current` while the user is on it, or `todo`. */
export type StepDisplay = StepOutcome | 'current' | 'todo'

export function displayOf(step: StepId, current: StepId, outcomes: StepOutcomes): StepDisplay {
	return step === current ? 'current' : (outcomes[step] ?? 'todo')
}

const RAIL_STATUS = {
	current: 'In progress',
	saved: 'Saved',
	skipped: 'Skipped',
	todo: '',
} as const satisfies Record<StepDisplay, string>

/** The line under a step's name in the rail. Blank for a step not started: the row still keeps its height. */
export function railStatus(display: StepDisplay): string {
	return RAIL_STATUS[display]
}

/** What a screen reader hears for a rail item or bar segment: "Step 2, Avatar: skipped". */
export function stepSummary(step: StepId, display: StepDisplay): string {
	const index = STEPS.findIndex(({ id }) => id === step)
	const state = display === 'todo' ? 'not started' : display

	return `Step ${index + 1}, ${STEPS[index]?.title ?? ''}: ${state}`
}

/** The caption under the narrow progress bar. */
export function barCaption(current: StepId): string {
	const index = STEPS.findIndex(({ id }) => id === current)

	return `Step ${index + 1} of ${STEPS.length} · ${STEPS[index]?.title ?? ''}`
}

/*
 * The picture a person picks or drops on the avatar step, checked in the browser for quick feedback.
 */

/** Mirrors `BODY_LIMITS.avatar`. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024

export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']

/** What is wrong with a picked or dropped file, or null. The server still sniffs the bytes itself. */
export function avatarFileProblem(file: { type: string; size: number }): string | null {
	if (!AVATAR_TYPES.includes(file.type)) {
		return 'Use a JPEG, PNG, WebP, GIF or AVIF image.'
	}

	if (file.size > AVATAR_MAX_BYTES) {
		return 'That picture is over 2 MB. Choose a smaller one.'
	}

	return null
}

/*
 * Display name.
 */

/** The name as it would be saved: trimmed, runs of whitespace collapsed, empty meaning "use the username". */
export function normalizedName(input: string): string {
	return input.trim().replaceAll(/\s+/gu, ' ')
}

export interface NamePreview {
	name: string
	note: string
	/** The text the preview's avatar takes its initial from. */
	initialSource: string
}

/** The two lines of the name preview: the trimmed name as typed (the username while blank), then what it means. */
export function namePreview(username: string, draft: string): NamePreview {
	const typed = normalizedName(draft)

	if (typed === '') {
		return {
			name: username,
			note: `You’ll appear as ${username} (your username)`,
			initialSource: username,
		}
	}

	return { name: typed, note: 'You’ll appear as your display name', initialSource: typed }
}
