import { getContext, setContext } from 'svelte'

/** What `Player.Controls` gives the settings menu inside it. */
export interface ControlsContext {
	/** The point the settings panel pins to, at the player's edge above the bar. */
	readonly anchor: HTMLElement | null
}

const CONTROLS_CONTEXT = Symbol('player-controls')

export function setControlsContext(context: ControlsContext): void {
	setContext(CONTROLS_CONTEXT, context)
}

/** The surrounding `Player.Controls`, or undefined outside one. */
export function getControlsContext(): ControlsContext | undefined {
	return getContext<ControlsContext | undefined>(CONTROLS_CONTEXT)
}
