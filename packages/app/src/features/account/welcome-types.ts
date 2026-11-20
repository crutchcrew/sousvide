import type { StepId, StepOutcome } from '#/lib/welcome-steps'
import type { User } from '#/server/user'

/** The fields a step posts, as typed, to show again when the step is rendered with a problem. */
export type WelcomeValues = Record<string, string>

/** What the Gravatar part of the avatar step shows under the email field. */
export type GravatarView =
	| { status: 'idle' }
	/** `image` is a `data:` URL of the picture: it is shown before it is chosen and stored nowhere. */
	| { status: 'found'; email: string; image: string }
	| { status: 'none' }
	| { status: 'invalid' }
	| { status: 'limited'; retryAfter: number }
	| { status: 'error' }

/** A step rendered again where it stands, with what to show and the status to answer with. */
export interface WelcomeRender {
	status: 200 | 413 | 422 | 429 | 502
	/** Problems with single fields, by field name. */
	fieldErrors: Record<string, string>
	/** A problem with the step as a whole, such as a body over the limit. */
	message: string | null
	values: WelcomeValues
	gravatar: GravatarView
}

export interface StepContext {
	form: FormData
	user: User
	step: StepId
	next: string
	intent: string
	/** The outcome recorded for this step before, if any. */
	previous: StepOutcome | undefined
}

/**
 * What a step's handler decided: move on to the next step with an outcome, stay on this step (after
 * a change that is already stored), or render this step again with a problem or a lookup result.
 */
export type StepResult =
	| { advance: StepOutcome }
	| { stay: StepOutcome | null }
	| { render: Partial<WelcomeRender> }

/**
 * Nothing changed: it counts as skipped, unless the step was saved before (opening a saved step and
 * pressing Continue must not undo that).
 */
export function unchanged(previous: StepOutcome | undefined): StepResult {
	return { advance: previous === 'saved' ? 'saved' : 'skipped' }
}
