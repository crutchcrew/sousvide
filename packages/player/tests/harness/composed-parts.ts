import type { ProgressSegment } from '../../src/ui'

/** The parts `composed-player.svelte` can switch on and off. */
export interface Parts {
	controls: boolean
	keyboard: boolean
	segments: ProgressSegment[]
}

/** Switches the harness's parts on and off. */
export type SetParts = (next: Partial<Parts>) => void
