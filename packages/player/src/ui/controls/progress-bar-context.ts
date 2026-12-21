import { getContext, setContext } from 'svelte'

/** Where the pointer is over `Player.ProgressBar`, for the parts inside it. */
export interface ProgressBarContext {
	/** The label's place along the bar, as a percentage of its width. */
	readonly at: number
	/** The time there, in seconds. */
	readonly time: number
	/** The pointer is over a bar that can seek a video (not live). */
	readonly hovering: boolean
}

const PROGRESS_BAR_CONTEXT = Symbol('player-progress-bar')

export function setProgressBarContext(context: ProgressBarContext): void {
	setContext(PROGRESS_BAR_CONTEXT, context)
}

export function getProgressBarContext(): ProgressBarContext {
	return getContext<ProgressBarContext>(PROGRESS_BAR_CONTEXT)
}
