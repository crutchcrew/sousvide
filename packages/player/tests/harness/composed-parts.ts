import type { ProgressSegment } from '../../src/ui'

/** The parts `composed-player.svelte` can switch on and off. */
export interface Parts {
	autoSkip?: boolean
	promptSkip?: boolean
	longAutoSkip?: boolean
	touchingAutoSkip?: boolean
	tapSeek?: boolean
	controls: boolean
	keyboard: boolean
	segments: ProgressSegment[]
}

/** Switches the harness's parts on and off. */
export type SetParts = (next: Partial<Parts>) => void
