import type { PlayerSpec, ProgressSegment } from '../../src/ui'

/** The parts `composed-player.svelte` can switch on and off. */
export interface Parts {
	autoSkip?: boolean
	promptSkip?: boolean
	longAutoSkip?: boolean
	touchingAutoSkip?: boolean
	tapSeek?: boolean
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
