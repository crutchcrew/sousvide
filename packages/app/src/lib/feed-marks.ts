import { toast } from '@sousvide/ui/toast'

/* Hiding is its own list: it is never a recommendation signal. */
export type MarkList = 'hidden' | 'feedback'

export type MarkKind = 'video' | 'channel'

/** One reversible mark: what was marked in which list, so Undo can take it back. */
export interface Mark {
	list: MarkList
	kind: MarkKind
	id: string
}

const PATHS = { hidden: '/api/hidden', feedback: '/api/feed/feedback' } as const

/** Sets the mark (`PUT`) or takes it back (`DELETE`); false when the request failed. */
async function send(mark: Mark, method: 'PUT' | 'DELETE'): Promise<boolean> {
	try {
		const response = await fetch(
			`${PATHS[mark.list]}/${mark.kind}s/${encodeURIComponent(mark.id)}`,
			{ method },
		)

		return response.ok
	} catch {
		return false
	}
}

function undoMessage({ list, kind }: Mark): string {
	if (list === 'hidden') {
		return kind === 'video' ? 'Video hidden' : 'Channel hidden'
	}

	return kind === 'video' ? 'Video removed from feed' : 'Channel removed from recommendations'
}

/**
 * Hides a video or channel, or tells the feed to stop recommending it, then hides `card` and shows
 * an undo toast for 10 s. The card menu and the watch page's "More actions" menu share it; the
 * watch page has no card to hide. A failed request changes nothing. Undo takes the mark back and
 * restores the card; when that request fails the toast stays, so the user can retry.
 */
export async function markWithUndo(mark: Mark, card: HTMLElement | null): Promise<void> {
	if (!(await send(mark, 'PUT'))) {
		return
	}

	card?.style.setProperty('display', 'none')

	toast({
		message: undoMessage(mark),
		duration: 10_000,
		action: {
			label: 'Undo',
			onclick: async () => {
				if (!(await send(mark, 'DELETE'))) {
					return false
				}

				card?.style.removeProperty('display')

				return true
			},
		},
	})
}
