import { onPlayerSeek } from '#/lib/player-seek'

import type { PlayerState } from './player.state'

/**
 * Answers `seekPlayer` requests from elsewhere on the page, such as a comment timestamp: jumps,
 * plays if paused, and scrolls the player into view when part of it is off screen. Returns the
 * remover.
 */
export function listenForSeek(
	player: PlayerState,
	root: () => HTMLElement | undefined,
): () => void {
	return onPlayerSeek((seconds) => {
		player.seekTo(seconds)

		if (player.paused) {
			player.togglePlay()
		}

		const element = root()
		const box = element?.getBoundingClientRect()

		if (box && (box.top < 0 || box.bottom > innerHeight)) {
			element?.scrollIntoView({
				block: 'start',
				behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
			})
		}
	})
}
