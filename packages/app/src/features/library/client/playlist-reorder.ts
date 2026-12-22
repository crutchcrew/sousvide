import { announcePlaylistChange } from '#/lib/list-changes'

/* Reorder: drag the grip, or focus it and press ArrowUp / ArrowDown. */
let pending = Promise.resolve()

/* Dev builds add a stray `<script>` to the list, so only count the `<li>` rows. */
function rowsOf(list: HTMLElement): Element[] {
	return [...list.children].filter((el) => el instanceof HTMLLIElement)
}

function videoIdOf(el: Element | null) {
	return el instanceof HTMLElement ? (el.dataset.videoId ?? null) : null
}

/* The API moves a video to just below the one it names: the row above, or null for the top. */
function saveOrder(list: HTMLElement, row: HTMLElement) {
	const { playlistId } = list.dataset
	const videoId = videoIdOf(row)

	if (playlistId === undefined || videoId === null) {
		return
	}

	const body = JSON.stringify({ after: videoIdOf(row.previousElementSibling) })

	/* One request at a time, so quick key presses land in order. */
	pending = pending.then(async () => {
		const res = await fetch(`/api/playlists/${playlistId}/videos/${videoId}`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body,
		}).catch(() => null)

		if (res?.ok === true) {
			announcePlaylistChange(playlistId)
		} else {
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

/*
 * A page holds a slice of the playlist. A row dropped at the slice's first place while more rows
 * sit above it has no row to name, and null is the very top of the whole playlist, so that move
 * is refused. The last place is fine: the row above it is on the page.
 */
function landsOffPage(list: HTMLElement, row: Element): boolean {
	return list.dataset.moreAbove !== undefined && rowsOf(list)[0] === row
}

function dragHandleOf(e: Event) {
	return e.target instanceof Element ? e.target.closest<HTMLElement>('[data-drag-handle]') : null
}

export function bindReorder(list: HTMLElement): void {
	list.addEventListener('keydown', (e) => {
		const handle = dragHandleOf(e)
		const row = handle?.closest('li')

		if (!handle || !row || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) {
			return
		}

		e.preventDefault()

		const rows = rowsOf(list)
		const target = rows.indexOf(row) + (e.key === 'ArrowUp' ? -1 : 1)

		const neighbour = rows.find((_, index) => index === target)

		if (!neighbour) {
			return
		}

		if (e.key === 'ArrowUp') {
			neighbour.before(row)
		} else {
			neighbour.after(row)
		}

		if (landsOffPage(list, row)) {
			/* Undo: the row goes back next to the neighbour it came from. */
			if (e.key === 'ArrowUp') {
				neighbour.after(row)
			} else {
				neighbour.before(row)
			}

			handle.focus()

			return
		}

		handle.focus()
		announceMove(list, row)
		saveOrder(list, row)
	})

	list.addEventListener('pointerdown', (e) => {
		const handle = dragHandleOf(e)
		const row = handle?.closest('li')

		if (!handle || !row || e.button !== 0) {
			return
		}

		/* Closures below lose the narrowing of `handle` and `row`, so name the narrowed values. */
		const grip = handle
		const item = row
		e.preventDefault()
		grip.focus()
		/* Capture on the list: moving the row re-inserts its handle, which would drop the capture. */
		list.setPointerCapture(e.pointerId)
		item.dataset.dragging = ''
		/* The row above, not the one below: rows can be appended to the list during the drag. */
		const origin = item.previousElementSibling
		let moved = false

		/* The row goes before the first other row whose middle is below the pointer. */
		function onMove(move: PointerEvent) {
			const below = rowsOf(list).find((other) => {
				const box = other.getBoundingClientRect()

				return other !== item && move.clientY < box.top + box.height / 2
			})

			if (below ? item.nextElementSibling !== below : rowsOf(list).at(-1) !== item) {
				if (below) {
					below.before(item)
				} else {
					list.append(item)
				}

				moved = true
			}
		}

		function stop() {
			list.removeEventListener('pointermove', onMove)
			list.removeEventListener('pointerup', onUp)
			list.removeEventListener('pointercancel', onCancel)
			delete item.dataset.dragging
		}

		/* A cancelled gesture puts the row back where it started and saves nothing. */
		function restore() {
			if (origin) {
				origin.after(item)
			} else {
				list.prepend(item)
			}
		}

		function onCancel() {
			stop()
			restore()
		}

		function onUp() {
			stop()

			if (!moved) {
				return
			}

			if (landsOffPage(list, item)) {
				restore()

				return
			}

			announceMove(list, item)
			saveOrder(list, item)
		}

		list.addEventListener('pointermove', onMove)
		list.addEventListener('pointerup', onUp)
		list.addEventListener('pointercancel', onCancel)
	})
}
