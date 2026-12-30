import type { PlayerSpec, PlayerState, ProgressSegment } from '../../src/ui'

/** The parts `composed-player.svelte` can switch on and off. */
export interface Parts {
	autoSkip?: boolean
	promptSkip?: boolean
	longAutoSkip?: boolean
	touchingAutoSkip?: boolean
	tapSeek?: boolean
	sleepTimer?: boolean
	/** Takes the player the parts sit in. */
	expose?: (player: PlayerState) => void
	/** The video; another one loads in place. */
	spec: PlayerSpec
	controls: boolean
	/** The frame preview over the seek bar, which `controls` shows. */
	preview?: boolean
	keyboard: boolean
	segments: ProgressSegment[]
}

/** Switches the harness's parts on and off. */
export type SetParts = (next: Partial<Parts>) => void
