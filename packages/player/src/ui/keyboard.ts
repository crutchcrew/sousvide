import type { Attachment } from 'svelte/attachments'

import type { PlayerState } from './player.state'
import { isCharacterKey, shortcutKey, usesOptionKey } from './shortcut-keys'
import { PLAYER_SHORTCUTS, type Shortcut } from './shortcuts'

/** The player's keys that scroll a focused log, such as the live chat; the others still act on the player. */
const LOG_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End'])

/**
 * Whether a key press on `target` belongs to that element (typing, sliders, menus and the buttons
 * that open them, scrolling a log), not the player. The seek bar is exempt: its arrows keep skipping by `seekStep`.
 */
function ownsKey(target: EventTarget | null, key: string): boolean {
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

	if (LOG_KEYS.has(key) && target.closest('[role="log"]')) {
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

	return ownsKey(target, ' ') || target.closest(SPACE_CONTROLS) !== null
}

/** An open dialog, menu or listbox, wherever the focus is. A closed popover menu stays mounted, so it doesn't count. */
const OPEN_LAYER =
	'dialog[open], :is([role="menu"], [role="listbox"]):is(:popover-open, :not([popover]))'

export interface KeyboardOptions {
	/** Every shortcut that works: `PLAYER_SHORTCUTS` and the page's own. */
	shortcuts?: readonly Shortcut[]
	/** Whether letters, digits and punctuation do anything; the other keys always do. */
	characterKeys?: boolean
}

/**
 * Runs `shortcuts` anywhere on the page, except where the focused element or an open menu or dialog
 * takes the key. Runs in the capture phase and stops the event, so nothing else (a focused button,
 * page scroll) acts on it too. Attach it to the player root.
 */
export function keyboard(
	player: PlayerState,
	{ shortcuts = PLAYER_SHORTCUTS, characterKeys = true }: KeyboardOptions = {},
): Attachment<HTMLElement> {
	const byKey = new Map(
		shortcuts.flatMap((shortcut) => shortcut.keys.map((key) => [key, shortcut] as const)),
	)

	return (root) => {
		const option = usesOptionKey()

		function onKeyDown(event: KeyboardEvent) {
			if (event.defaultPrevented || event.isComposing) {
				return
			}

			const key = shortcutKey(event, option)
			const shortcut = key === null ? undefined : byKey.get(key)

			if (key === null || !shortcut || (!characterKeys && isCharacterKey(key))) {
				return
			}

			if (
				(!player.playable && shortcut.anytime !== true) ||
				shortcut.when?.(player) === false ||
				(key === ' ' ? ownsSpace(event.target, root) : ownsKey(event.target, key)) ||
				document.querySelector(OPEN_LAYER) !== null ||
				// The page makes the player inert under a layer of its own, such as the app's drawer.
				root.closest('[inert]') !== null
			) {
				return
			}

			// Also keeps the page from scrolling, on every repeat of a held key.
			event.preventDefault()
			event.stopPropagation()

			if (!event.repeat || shortcut.repeat === true) {
				shortcut.run(player, event, key)
			}
		}

		document.addEventListener('keydown', onKeyDown, true)

		return () => {
			document.removeEventListener('keydown', onKeyDown, true)
		}
	}
}
