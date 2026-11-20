/*
 * Interactive player fragment (`01 · Playback`): clickable chapters, seek segments, SponsorBlock
 * switch and on-media skip pill. Reads its timeline from `lib/player-timeline.ts` so Astro, CSS
 * and client behavior stay in lockstep. The markup starts `aria-hidden="true" inert` for no-JS;
 * init removes both once listeners are live.
 */

import {
	activeSponsor,
	chapterLabel,
	CHAPTERS,
	formatTime,
	INITIAL_CHAPTER,
	timelineFill,
	TOTAL_SEC,
} from '../lib/player-timeline'

interface PlayerRefs {
	video: HTMLElement | null
	seekbar: HTMLElement | null
	timeEl: HTMLElement | null
	labelEl: HTMLElement | null
	skipBtn: HTMLButtonElement | null
	sponsorBtn: HTMLButtonElement | null
	statusEl: HTMLElement | null
	chapters: HTMLButtonElement[]
	seeks: HTMLButtonElement[]
}

interface PlayerState {
	chapter: number
	timeSec: number
	sponsorOn: boolean
}

/* The pending frame that writes an announcement, so a later interaction can cancel it. */
let announceFrame = 0

function announce(el: HTMLElement | null, message: string): void {
	if (!el) {
		return
	}

	el.textContent = ''
	cancelAnimationFrame(announceFrame)
	announceFrame = requestAnimationFrame(() => {
		el.textContent = message
	})
}

function clearAnnouncement(el: HTMLElement | null): void {
	cancelAnimationFrame(announceFrame)

	if (el) {
		el.textContent = ''
	}
}

function renderChapters(refs: PlayerRefs, state: PlayerState): void {
	for (const [index, button] of refs.chapters.entries()) {
		if (index === state.chapter) {
			button.setAttribute('aria-current', 'true')
		} else {
			button.removeAttribute('aria-current')
		}
	}

	for (const [index, segment] of refs.seeks.entries()) {
		if (index === state.chapter) {
			segment.setAttribute('aria-current', 'true')
		} else {
			segment.removeAttribute('aria-current')
		}
	}
}

function renderPlayer(refs: PlayerRefs, state: PlayerState): void {
	const current = CHAPTERS[state.chapter]

	if (refs.video) {
		for (const entry of CHAPTERS) {
			refs.video.classList.toggle(entry.thumb, entry.thumb === current.thumb)
		}
	}

	if (refs.seekbar) {
		refs.seekbar.style.setProperty('--fill', timelineFill(state.timeSec))
	}

	if (refs.timeEl) {
		refs.timeEl.textContent = `${formatTime(state.timeSec)} / ${formatTime(TOTAL_SEC)}`
	}

	if (refs.labelEl) {
		refs.labelEl.textContent = chapterLabel(state.chapter, current)
	}

	renderChapters(refs, state)

	if (refs.sponsorBtn) {
		refs.sponsorBtn.setAttribute('aria-checked', String(state.sponsorOn))
	}

	if (refs.skipBtn) {
		const segment = state.sponsorOn ? activeSponsor(current, state.timeSec) : undefined

		refs.skipBtn.hidden = segment === undefined

		if (segment) {
			const label = refs.skipBtn.querySelector<HTMLElement>('[data-skip-label]')

			if (label) {
				label.textContent = segment.label
			}
		}
	}
}

function collectRefs(root: HTMLElement): PlayerRefs {
	return {
		video: root.querySelector<HTMLElement>('[data-player-video]'),
		seekbar: root.querySelector<HTMLElement>('[data-player-seekbar]'),
		timeEl: root.querySelector<HTMLElement>('[data-player-time]'),
		labelEl: root.querySelector<HTMLElement>('[data-player-label]'),
		skipBtn: root.querySelector<HTMLButtonElement>('[data-player-skip]'),
		sponsorBtn: root.querySelector<HTMLButtonElement>('[data-player-sponsor]'),
		statusEl: root.querySelector<HTMLElement>('[data-player-status]'),
		chapters: [...root.querySelectorAll<HTMLButtonElement>('[data-player-chapter]')],
		seeks: [...root.querySelectorAll<HTMLButtonElement>('[data-player-seek]')],
	}
}

export function initPlayerDemo(): void {
	const root = document.querySelector<HTMLElement>('[data-player-demo]')

	if (!root) {
		return
	}

	root.removeAttribute('aria-hidden')
	root.inert = false

	const refs = collectRefs(root)
	// Keep in step with `.chlist:not(:focus-within) { display: none }` in landing.css: below 600px
	// the chapter list is hidden and the seek segments become the chapter controls.
	const narrowMedia = matchMedia('(max-width: 599px)')

	const state: PlayerState = {
		chapter: INITIAL_CHAPTER,
		timeSec: CHAPTERS[INITIAL_CHAPTER].seekSec,
		sponsorOn: true,
	}

	/* The chapter control people can see and reach: a seek segment on phones, otherwise the list. */
	function visibleControl(chapter: number): HTMLButtonElement | undefined {
		return narrowMedia.matches ? refs.seeks[chapter] : refs.chapters[chapter]
	}

	function syncTabStops(): void {
		const useSeekStops = narrowMedia.matches
		const active = document.activeElement

		// The chapter the focused control stands for (it may differ from the selected one).
		const focusedChapter =
			active instanceof HTMLButtonElement
				? Math.max(refs.seeks.indexOf(active), refs.chapters.indexOf(active))
				: -1

		if (refs.seekbar) {
			if (useSeekStops) {
				refs.seekbar.removeAttribute('aria-hidden')
			} else {
				refs.seekbar.setAttribute('aria-hidden', 'true')
			}
		}

		for (const segment of refs.seeks) {
			segment.tabIndex = useSeekStops ? 0 : -1
		}

		// A resize can hide the focused control; hand focus to the one that replaced it.
		if (focusedChapter !== -1) {
			visibleControl(focusedChapter)?.focus()
		}
	}

	root.addEventListener('click', (event) => {
		if (!(event.target instanceof Element)) {
			return
		}

		const chapterTarget = event.target.closest<HTMLElement>(
			'[data-player-chapter], [data-player-seek]',
		)

		if (chapterTarget) {
			const next = Number(chapterTarget.dataset.playerChapter ?? chapterTarget.dataset.playerSeek)

			if (Number.isInteger(next) && next >= 0 && next < CHAPTERS.length) {
				state.chapter = next
				state.timeSec = CHAPTERS[next].seekSec
				clearAnnouncement(refs.statusEl)
				renderPlayer(refs, state)

				// A mouse click on the desktop seek bar would leave focus inside the aria-hidden bar.
				if (chapterTarget.dataset.playerSeek !== undefined && !narrowMedia.matches) {
					refs.chapters[next]?.focus()
				}
			}

			return
		}

		if (event.target.closest('[data-player-sponsor]')) {
			state.sponsorOn = !state.sponsorOn
			clearAnnouncement(refs.statusEl)
			renderPlayer(refs, state)

			return
		}

		if (event.target.closest('[data-player-skip]')) {
			const segment = activeSponsor(CHAPTERS[state.chapter], state.timeSec)

			if (segment) {
				state.chapter = segment.skipToChapter
				state.timeSec = segment.skipToSec
				renderPlayer(refs, state)

				const landed = CHAPTERS[state.chapter]

				announce(
					refs.statusEl,
					`${chapterLabel(state.chapter, landed)}, ${formatTime(state.timeSec)}`,
				)

				visibleControl(state.chapter)?.focus()
			}
		}
	})

	narrowMedia.addEventListener('change', syncTabStops)
	syncTabStops()
	renderPlayer(refs, state)
}
