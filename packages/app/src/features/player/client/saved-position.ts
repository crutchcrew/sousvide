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
	/** The last position sent. */
	let sent: Position | null = null
	/** By video, how many requests are in flight. One video's never hold up another's. */
	const inFlight = new Map<string, number>()
	/** By video, the position to send once none is in flight. */
	const pending = new Map<string, number>()

	async function send(videoId: string, seconds: number) {
		sent = { videoId, seconds }
		inFlight.set(videoId, (inFlight.get(videoId) ?? 0) + 1)
		await patchWatch(videoId, { progress: seconds })
		const left = (inFlight.get(videoId) ?? 1) - 1

		if (left > 0) {
			inFlight.set(videoId, left)

			return
		}

		inFlight.delete(videoId)
		const next = pending.get(videoId)

		if (next !== undefined) {
			pending.delete(videoId)
			await send(videoId, next)
		}
	}

	/* Within a second of the last send is nothing worth sending (repeated pause and hidden events), unless another position waits to follow it. */
	function save({ videoId, seconds }: Position, leaving: boolean) {
		const last = pending.get(videoId) ?? seconds

		if (
			sent?.videoId === videoId &&
			Math.abs(seconds - sent.seconds) < 1 &&
			Math.abs(seconds - last) < 1
		) {
			return
		}

		const busy = inFlight.has(videoId)

		// Requests can reach the server out of order, so the last position goes once the others are done.
		if (busy) {
			pending.set(videoId, seconds)
		}

		// Leaving doesn't wait, since the page may be closing. If it stays, the position above follows.
		if (leaving || !busy) {
			// oxlint-disable-next-line eslint/no-void -- `patchWatch` never rejects.
			void send(videoId, seconds)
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
	}
}
