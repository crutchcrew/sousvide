/*
 * The bandwidth estimate kept between videos, so a load starts from what the last one measured
 * instead of a fixed guess. YouTube keeps its estimate 30 days and saves it every 30 s. Kept apart
 * from the engine, without Shaka or storage, so the rules have a spec.
 */

/** An estimate is forgotten this long after it was saved, as YouTube's is. */
export const BANDWIDTH_MAX_AGE_MS = 30 * 24 * 60 * 60_000

/** How often a playing VOD saves its estimate, so a closed or crashed tab still leaves a recent one. */
export const BANDWIDTH_SAVE_INTERVAL_MS = 30_000

/*
 * After the connection changes, Shaka's averages still mostly describe the old network, so nothing
 * is saved for this long.
 */
export const CONNECTION_SETTLE_MS = 15_000

/** Shaka's own guess, for a VOD with nothing saved. */
export const VOD_DEFAULT_ESTIMATE = 1_000_000

/*
 * Every live stream's seed. Live samples qualify only from ~2.6 Mbps (`LIVE_ABR_OVERRIDES`), so on a
 * slower link the seed holds, and Shaka's 1 Mbps would start a faster one at 240p.
 */
export const LIVE_DEFAULT_ESTIMATE = 5_000_000

/** The key for a browser that doesn't say what kind of connection it is on. */
export const SHARED_CONNECTION = 'shared'

/*
 * `navigator.connection.type` values that name a kind of link. `none`, `unknown`, `other` and
 * `mixed` say nothing about it, and most browsers report no type at all, so they share one value.
 */
const CONNECTION_TYPES = new Set(['bluetooth', 'cellular', 'ethernet', 'wifi', 'wimax'])

export interface SavedEstimate {
	bitsPerSecond: number
	savedAt: number
}

/** One estimate per connection key (`connectionKey`). */
export type SavedEstimates = Readonly<Partial<Record<string, SavedEstimate>>>

/**
 * Where an estimate is kept: one per kind of connection, so a phone doesn't start Wi-Fi playback
 * from its cellular estimate.
 */
export function connectionKey(type: string | undefined): string {
	return type !== undefined && CONNECTION_TYPES.has(type) ? type : SHARED_CONNECTION
}

/** The estimate saved for `key`, or null when there is none or it is more than 30 days old. */
export function savedEstimate(estimates: SavedEstimates, key: string, now: number): number | null {
	const saved = estimates[key]

	return saved !== undefined && now - saved.savedAt <= BANDWIDTH_MAX_AGE_MS
		? saved.bitsPerSecond
		: null
}

/** `estimates` with `key` set to `latest` and the estimates expired by then dropped. */
export function withEstimate(
	estimates: SavedEstimates,
	key: string,
	latest: SavedEstimate,
): SavedEstimates {
	const kept = Object.entries(estimates).filter(
		([, saved]) => saved !== undefined && latest.savedAt - saved.savedAt <= BANDWIDTH_MAX_AGE_MS,
	)

	return Object.fromEntries([...kept, [key, latest]])
}

/**
 * What a load starts from. A VOD: the saved estimate, else Shaka's guess. A live stream: always
 * 5 Mbps. Live samples now track the link, but on a slow one they qualify too late for a high saved
 * estimate: measured 2026-11-17, a saved 20 Mbps on a 3 Mbps link held for 17 s at 1080p and the
 * drained buffer stalled four times.
 */
export function seedEstimate({ saved, live }: { saved: number | null; live: boolean }): number {
	if (live) {
		return LIVE_DEFAULT_ESTIMATE
	}

	return saved ?? VOD_DEFAULT_ESTIMATE
}

/**
 * The estimate worth keeping from a load, or null. Never from live: its concurrent segment
 * requests share the link, so it reads below it.
 * Not the seed itself: Shaka reports the seed until it has enough samples, and saving it would
 * renew an old estimate nothing measured. Not within 15 s of a connection change
 * (`connectionChangedAt`), when it would go under the new connection's key.
 */
export function estimateToSave({
	estimate,
	seed,
	live,
	connectionChangedAt,
	now,
}: {
	estimate: number
	seed: number
	live: boolean
	connectionChangedAt: number | null
	now: number
}): number | null {
	const settled = connectionChangedAt === null || now - connectionChangedAt >= CONNECTION_SETTLE_MS

	return settled && !live && Number.isFinite(estimate) && estimate > 0 && estimate !== seed
		? estimate
		: null
}
