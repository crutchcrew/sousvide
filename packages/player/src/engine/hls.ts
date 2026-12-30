/* Works around two bugs of Shaka 5.3.8 that stop an HLS stream for good. 5.4.0 has the same code in both places. */
import type shaka from '@crutchcrew/shaka'

/** How often a switch waits again because Shaka closed a segment index meanwhile. */
const MAX_ROUNDS = 3

const DATE_RANGE = /^#EXT-X-DATERANGE:.*(?:\r?\n|$)/gmu

/**
 * An HLS playlist without its date ranges, or null when it has none. YouTube marks ads in a live
 * stream with them. When one covers the live edge, Shaka's HLS parser waits for an ad manager to
 * answer (`onMetadata` in player.js), and this build has none: the load never ended (2026-12-30).
 * Nothing here reads date ranges.
 */
export function withoutDateRanges(data: ArrayBuffer | ArrayBufferView): ArrayBuffer | null {
	const playlist = new TextDecoder().decode(data)
	const kept = playlist.replaceAll(DATE_RANGE, '')

	return kept === playlist ? null : new TextEncoder().encode(kept).buffer
}

/** A player and what its `getManifest()` returned: that logs a warning on every call, so a pick reads it once. */
export interface LoadedStream {
	player: shaka.Player
	manifest: shaka.extern.Manifest | null
}

function streamsOf({ manifest }: LoadedStream, id: number | undefined): shaka.extern.Stream[] {
	const variant = manifest?.variants.find((candidate) => candidate.id === id)

	return [variant?.video ?? null, variant?.audio ?? null].filter((stream) => stream !== null)
}

function activeStreams(loaded: LoadedStream): shaka.extern.Stream[] {
	return streamsOf(loaded, loaded.player.getVariantTracks().find(({ active }) => active)?.id)
}

/**
 * Loads the playlists of variant `id` before a switch to it. Shaka otherwise loads them during the
 * switch, and a second switch then can stop the stream: the update that waited for the first
 * playlist sets its next timer while the buffer is being cleared, the timer fires before that is
 * done, does nothing, and keeps the slot of every later one (`onUpdate_` in streaming_engine.js).
 * So the playing variant's playlists must be in too, for no update to be waiting when the switch
 * comes. A playlist that fails is left to Shaka, which retries it in the switch.
 */
export async function loadPlaylists(
	loaded: LoadedStream,
	id: number,
	isCurrent: () => boolean,
): Promise<void> {
	for (let round = 0; round < MAX_ROUNDS && isCurrent(); round += 1) {
		const streams = new Set([...activeStreams(loaded), ...streamsOf(loaded, id)])
		// oxlint-disable-next-line eslint/no-await-in-loop -- each round looks at what the last one left
		await Promise.allSettled(
			[...streams].map(async (stream) => {
				await stream.createSegmentIndex()
			}),
		)
		// Shaka's own update may have asked for a playlist after this did: let it go first.
		// oxlint-disable-next-line eslint/no-await-in-loop -- as above
		await new Promise((resolve) => {
			setTimeout(resolve, 0)
		})

		const wanted = [...activeStreams(loaded), ...streamsOf(loaded, id)]

		if (wanted.every(({ segmentIndex }) => segmentIndex !== null)) {
			return
		}
	}
}

/** Lets go of variant `id`'s playlists, which Shaka refreshes while they are open, but for those in use. */
export function closePlaylists(
	loaded: LoadedStream,
	id: number,
	next: { id: number } | null,
): void {
	const used = new Set([...activeStreams(loaded), ...streamsOf(loaded, next?.id)])

	for (const stream of streamsOf(loaded, id)) {
		if (!used.has(stream)) {
			stream.closeSegmentIndex?.()
		}
	}
}
