import type { PlayerEventMap } from '@sousvide/player'

import { onPlaylistChange, type PlaylistChange } from '#/lib/list-changes'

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

/*
 * Shared by every player of the page: after a client navigation, a new player of the same video can
 * start while a request of the old one is still in flight.
 */

/** By video, how many requests are in flight. One video's never hold up another's. */
const inFlight = new Map<string, number>()

/** By video, the position to send once none is in flight. */
const pending = new Map<string, number>()

/** By video, the last position sent, unless that failed. */
const sent = new Map<string, Position>()

async function send(videoId: string, seconds: number) {
	const position = { videoId, seconds }
	sent.set(videoId, position)
	inFlight.set(videoId, (inFlight.get(videoId) ?? 0) + 1)
	const saved = await patchWatch(videoId, { progress: seconds })

	if (saved === null && sent.get(videoId) === position) {
		sent.delete(videoId)
	}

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
	const before = sent.get(videoId)
	const last = pending.get(videoId) ?? seconds

	if (
		before !== undefined &&
		Math.abs(seconds - before.seconds) < 1 &&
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

/*
 * The viewer changed the history, e.g. removed a video or marked it as watched, which a repeat would
 * undo. Nothing is lost: a player that left has sent its last position already, and one that plays
 * offers another.
 */
function dropPending({ detail: { playlistId, videoId } }: CustomEvent<PlaylistChange>) {
	if (!playlistId.startsWith('HL')) {
		return
	}

	if (videoId === undefined) {
		pending.clear()
	} else {
		pending.delete(videoId)
	}
}

/**
 * Sends each position `player` offers to the account, under the video it was offered for. Returns the
 * remover, which sends the last one.
 */
export function savePositions(
	player: PositionSource,
	records: (videoId: string) => boolean = () => true,
): () => void {
	// The viewer may have changed what the server holds since the last player, e.g. "Mark as watched".
	for (const videoId of sent.keys()) {
		if (!inFlight.has(videoId)) {
			sent.delete(videoId)
		}
	}

	// It stays when the player goes, since the queue does.
	onPlaylistChange(dropPending)

	const off = player.on('position', ({ leaving, ...position }) => {
		if (records(position.videoId)) {
			save(position, leaving)
		}
	})

	return () => {
		off()
		const { videoId } = player
		const seconds = player.position()

		if (videoId !== null && seconds !== null && records(videoId)) {
			save({ videoId, seconds }, true)
		}
	}
}
