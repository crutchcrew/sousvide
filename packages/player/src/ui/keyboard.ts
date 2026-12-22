import type { Attachment } from 'svelte/attachments'

import type { PlayerState } from './player.state'

/**
 * Whether a key press on `target` belongs to that element (typing, sliders, menus and the buttons
 * that open them), not the player. The seek bar is exempt: its arrows keep skipping by `seekStep`.
 */
function ownsArrowKeys(target: EventTarget | null, key?: string): boolean {
	if (!(target instanceof HTMLElement)) {
		return false
	}

	if (target.closest('[data-player-seek]')) {
		return false
	}

	// A menu trigger only takes ArrowDown (it opens the menu); the other arrows still seek and set volume.
	if (key === 'ArrowDown' && target.closest('[aria-haspopup="menu"]')) {
		return true
	}

	return (
		target.isContentEditable ||
		target.closest('input, textarea, select, [role="slider"], [role="menu"], [role="listbox"]') !==
			null
	)
}

/** Page controls that press themselves on space. */
const SPACE_CONTROLS =
	'button, a[href], summary, [role="button"], [role="checkbox"], [role="switch"], [role="radio"], [role="menuitem"], [role="option"], [role="tab"]'

/**
 * Whether space on `target` belongs to that element rather than play/pause. Inside the player only
 * menus keep it: on its buttons and sliders space would just repeat the last click.
 */
function ownsSpace(target: EventTarget | null, root: HTMLElement): boolean {
	if (!(target instanceof HTMLElement)) {
		return false
	}

	if (root.contains(target)) {
		/* A notice the page adds over the picture (`data-player-notice`, such as SponsorBlock's) is the one set of player buttons that space presses. */
		return target.closest('[role="menu"], [role="listbox"], [data-player-notice]') !== null
	}

	return ownsArrowKeys(target) || target.closest(SPACE_CONTROLS) !== null
}

/**
 * `f` toggles fullscreen where the Fullscreen API is missing (the native player or the in-page mode, whichever the button gives), and Esc leaves the in-page mode (the return value says whether the key was one of those):
 * elsewhere the browser owns Esc, and `f` is not a shortcut. The native player has its own Esc. Esc in an open menu closes the menu instead.
 */
function handleFullscreenKey(event: KeyboardEvent, player: PlayerState): boolean {
	if (event.key !== 'f' && event.key !== 'Escape') {
		return false
	}

	if (
		((event.key === 'f' && player.fullscreenKind !== 'api') || player.inPageFullscreen) &&
		!ownsArrowKeys(event.target) &&
		!event.repeat
	) {
		event.preventDefault()
		event.stopPropagation()
		// oxlint-disable-next-line eslint/no-void -- toggleFullscreen handles its own refusals and never rejects.
		void player.toggleFullscreen()
	}

	return true
}

/** Fraction of full volume one up/down press changes. */
const VOLUME_STEP = 0.05

const KEYS = new Set([' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'f', 'Escape'])

/**
 * Left/right arrows skip by `seekStep`, up/down change the volume and space plays/pauses, anywhere
 * on the page. Runs in the
 * capture phase and stops the event, so nothing else (a focused button, page scroll) acts on it too.
 * Attach it to the player root.
 */
export function keyboard(player: PlayerState): Attachment<HTMLElement> {
	return (root) => {
		function onKeyDown(event: KeyboardEvent) {
			if (!KEYS.has(event.key)) {
				return
			}

			if (
				event.defaultPrevented ||
				event.altKey ||
				event.ctrlKey ||
				event.metaKey ||
				event.shiftKey
			) {
				return
			}

			if (!player.playable) {
				return
			}

			if (event.key === ' ') {
				if (ownsSpace(event.target, root)) {
					return
				}

				// Also keeps the page from scrolling; a held key toggles only once.
				event.preventDefault()
				event.stopPropagation()

				if (!event.repeat) {
					player.togglePlay()
				}

				return
			}

			if (handleFullscreenKey(event, player)) {
				return
			}

			if (ownsArrowKeys(event.target, event.key)) {
				return
			}

			event.preventDefault()
			event.stopPropagation()

			if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
				player.nudgeVolume(event.key === 'ArrowUp' ? VOLUME_STEP : -VOLUME_STEP)

				return
			}

			if (event.key === 'ArrowLeft') {
				player.seekBy(-player.seekStep)

				return
			}

			/* On the seek bar the arrows only scrub; elsewhere a forward seek may skip a sponsor first. */
			if (event.target instanceof HTMLElement && event.target.closest('[data-player-seek]')) {
				player.seekBy(player.seekStep)

				return
			}

			player.seekForward()
		}

		document.addEventListener('keydown', onKeyDown, true)

		return () => {
			document.removeEventListener('keydown', onKeyDown, true)
		}
	}
}
