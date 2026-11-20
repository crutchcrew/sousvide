import type { Attachment } from 'svelte/attachments'

import type { PlayerState } from './player.state'

/** Hardware and OS media keys skip by `seekStep`, like the arrow keys. Attach it to the player root. */
export function mediaSession(player: PlayerState): Attachment<HTMLElement> {
	return () => {
		if (!('mediaSession' in navigator)) {
			// oxlint-disable-next-line unicorn/no-useless-undefined
			return undefined
		}

		// oxlint-disable-next-line eslint/no-shadow
		const { mediaSession } = navigator
		mediaSession.setActionHandler('seekbackward', () => {
			player.seekBy(-player.seekStep)
		})
		mediaSession.setActionHandler('seekforward', () => {
			player.seekBy(player.seekStep)
		})

		return () => {
			mediaSession.setActionHandler('seekbackward', null)
			mediaSession.setActionHandler('seekforward', null)
		}
	}
}
