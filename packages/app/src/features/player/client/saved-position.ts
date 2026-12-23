import type { PlayerEventMap } from '@sousvide/player'

import { patchWatch } from './watch-parts'

interface Position {
	videoId: string
	seconds: number
}

/** What it reads of `PlayerState`. */
interface PositionSource {
	readonly videoId: string | null
	position: () => number | null
	on: (name: 'position', handler: (event: PlayerEventMap['position']) => void) => () => void
}

/**
 * Sends each position `player` offers to the account, under the video it was offered for. Returns the
 * remover, which sends the last one.
 */
export function savePositions(player: PositionSource): () => void {
	let sent: Position | null = null
	/** The position that waits for the request in flight. */
	let pending: Position | null = null
	/** The videos with a request in flight: one video's never holds up another's. */
	const sending = new Set<string>()

	async function drain(videoId: string) {
		if (sending.has(videoId)) {
			return
		}

		sending.add(videoId)

		try {
			while (pending?.videoId === videoId) {
				const { seconds }: Position = pending
				pending = null
				// oxlint-disable-next-line eslint/no-await-in-loop -- One request at a time, so the last position lands last.
				await patchWatch(videoId, { progress: seconds })
			}
		} finally {
			sending.delete(videoId)
		}
	}

	/* Within a second of the last send is nothing worth sending (repeated pause and hidden events), unless that one still waits. Leaving sends now, without waiting for a request in flight. */
	function save({ videoId, seconds }: Position, leaving: boolean) {
		if (pending === null && sent?.videoId === videoId && Math.abs(seconds - sent.seconds) < 1) {
			return
		}

		sent = { videoId, seconds }

		if (leaving) {
			pending = null
			// oxlint-disable-next-line eslint/no-void -- `patchWatch` never rejects.
			void patchWatch(videoId, { progress: seconds })
		} else {
			pending = sent
			// oxlint-disable-next-line eslint/no-void -- See above.
			void drain(videoId)
		}
	}

	const off = player.on('position', ({ leaving, ...position }) => {
		save(position, leaving)
	})

	return () => {
		off()
		const { videoId } = player
		const seconds = player.position()

		if (videoId !== null && seconds !== null) {
			save({ videoId, seconds }, true)
		}

		pending = null
	}
}
