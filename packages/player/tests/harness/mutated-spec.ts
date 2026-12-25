import type { PlayerState } from '../../src/ui'

/** What `mutated-spec.svelte` hands over: its player, and a change of its spec in place. */
export interface MutatedPlayer {
	player: PlayerState
	change: (videoId: string, title: string) => void
}
