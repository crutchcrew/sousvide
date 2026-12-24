import { announcePlaylistChange } from '#/lib/list-changes'
import { rowsOf } from '#/lib/sortable/row-mover'
import { makeSortable } from '#/lib/sortable/sortable-list'

let pending = Promise.resolve()

/* A move wasn't saved, and the page is reloading to the saved order. */
let failed = false

/* The API moves a video to just below the one it names: the row above, or null for the top. */
function saveOrder(list: HTMLElement, row: HTMLElement, after: HTMLElement | null) {
	const { playlistId } = list.dataset
	const { videoId } = row.dataset

	if (playlistId === undefined || videoId === undefined) {
		return
	}

	const body = JSON.stringify({ after: after?.dataset.videoId ?? null })

	/* One request at a time, so quick key presses land in order. */
	pending = pending.then(async () => {
		/*
		 * The moves after a failed one were made in an order the server doesn't have. Reload again: the
		 * visitor can have stopped the first one, and would go on with moves that are never saved.
		 */
		if (failed) {
			location.reload()

			return
		}

		const res = await fetch(`/api/playlists/${playlistId}/videos/${videoId}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body,
		}).catch(() => null)

		if (res?.ok === true) {
			announcePlaylistChange(playlistId)
		} else {
			failed = true
			location.reload()
		}
	})
}

function announceMove(list: HTMLElement, row: HTMLElement) {
	const live = document.querySelector<HTMLElement>('#playlist-live')
	const rows = rowsOf(list)

	const name = row
		.querySelector('[data-drag-handle]')
		?.getAttribute('aria-label')
		?.replace(/^Reorder /u, '')

	if (live) {
		live.textContent = `${name ?? 'Video'} moved to position ${rows.indexOf(row) + 1} of ${rows.length}`
	}
}

/** Drag a row by its grip or by holding a finger on it, or focus the grip and press ArrowUp / ArrowDown. */
export function bindReorder(list: HTMLElement): void {
	if (list.dataset.canReorder === undefined) {
		return
	}

	const cancel = makeSortable(list, {
		onMove(row, after) {
			/*
			 * A page holds a slice of the playlist. A row dropped at the slice's first place while more
			 * rows sit above it has no row to name, and null is the very top of the whole playlist, so
			 * that move is refused. The last place is fine: the row above it is on the page.
			 */
			if (after === null && list.dataset.moreAbove !== undefined) {
				return
			}

			if (after) {
				after.after(row)
			} else {
				list.prepend(row)
			}

			announceMove(list, row)
			saveOrder(list, row, after)
		},
	})

	// Capture: `components/kept-lists.ts` copies the list on the same event, and a copy must not have a lifted row.
	document.addEventListener('astro:before-swap', cancel, { once: true, capture: true })
}
