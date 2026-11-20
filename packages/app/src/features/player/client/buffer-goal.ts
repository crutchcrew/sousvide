/**
 * Seconds a VOD buffers ahead before it has played, and for the first `HOLD_SECS` it plays. Every
 * media byte goes through our server, so a viewer who leaves early should have cost little. YouTube's
 * web player (`dynamicReadaheadConfig` {min 15 000, growth 1000 ms/s, max 120 000}) starts at 15 s and
 * grows at once; holding 10 s first fetched less than half as much by 30 s (2026-11-16), and keeps an upgrade Auto picks while it settles within ~10 s.
 */
export const START_BUFFER_AHEAD_SECS = 10

/** Seconds played before the goal grows, 1 s per second played. */
export const HOLD_SECS = 15

/** Where the growth stops. Live, ManagedMediaSource and a quota error use it too. */
export const BASE_BUFFER_AHEAD_SECS = 120

/** The raised goal never exceeds this. */
const MAX_BUFFER_AHEAD_SECS = 600

/** On a stable connection the buffer ahead grows until it holds about this much media (bits). */
const BUFFER_BUDGET_BITS = 150 * 8_000_000

/** No stall for this long, and bandwidth at least twice the playing variant's, makes a connection stable. */
const STABLE_AFTER_MS = 60_000

const STABLE_BANDWIDTH_RATIO = 2

/**
 * Media time one video has played, counted between updates while it was playing at the earlier one.
 * Media time, not wall time: the goal is in media seconds, so at 2x the hold and the growth keep the
 * same cushion as at 1x.
 */
export interface PlayingClock {
	/** Media milliseconds counted up to the last update. */
	playedMs: number
	/** When the last update found the video playing, or null when it didn't. */
	since: number | null
	/** The playback rate since `since`. */
	rate: number
}

export const STOPPED_CLOCK: PlayingClock = { playedMs: 0, since: null, rate: 1 }

/**
 * Adds the media time since the last update if the video was playing then, and keeps counting from
 * `now` at `rate` only if it is playing now. Called on every change between playing and not (a pause,
 * a stall, a seek, a load), on a rate change, and before the goal is read.
 */
export function updatePlayingClock(
	{ playedMs, since, rate: lastRate }: PlayingClock,
	{ playing, now, rate = 1 }: { playing: boolean; now: number; rate?: number },
): PlayingClock {
	return {
		playedMs: since === null ? playedMs : playedMs + (now - since) * lastRate,
		since: playing ? now : null,
		rate,
	}
}

/** What decides how far ahead a VOD buffers. */
export interface BufferAheadState {
	/**
	 * Media seconds this video has played since the startup cap lifted. Paused, stalled, seeking
	 * and loading time doesn't count: none of it says the viewer is still watching, and a tab left
	 * paused would otherwise fetch two minutes at once on resume.
	 */
	playingSecs: number
	/** The hidden cap applies (`hiddenCapApplies`): minutes of the cheap 360p would be dropped on return. */
	hiddenCapped: boolean
	/** The browser refused media in this load (a quota error). */
	bufferLimited: boolean
	/** Cellular or `saveData`. */
	constrained: boolean
	/** Milliseconds since the last stall, or since the load before the first. */
	msSinceStall: number
	/** Shaka's bandwidth estimate and the playing variant's bandwidth, in bits per second. */
	estimatedBandwidth: number
	streamBandwidth: number
}

/**
 * The goal before any raise: 10 s for the first 15 s played, then 1 s more per second played, up to
 * 120 s. A load starts with it.
 */
export function grownBufferAhead(playingSecs: number): number {
	return Math.min(
		BASE_BUFFER_AHEAD_SECS,
		START_BUFFER_AHEAD_SECS + Math.max(0, Math.floor(playingSecs) - HOLD_SECS),
	)
}

/**
 * Shaka's `bufferingGoal` for a VOD: 10 s, growing after 15 s played, up to 120 s. Once grown, a stable
 * connection raises it to as much as fits about 150 MB (at most 600 s), in 30 s steps so the goal
 * doesn't chase every variant or estimate wobble. A stall, a quota error, a constrained connection
 * or the hidden cap holds it at 120 s.
 */
export function bufferAheadGoal({
	playingSecs,
	hiddenCapped,
	bufferLimited,
	constrained,
	msSinceStall,
	estimatedBandwidth,
	streamBandwidth,
}: BufferAheadState): number {
	const grown = grownBufferAhead(playingSecs)

	const stable =
		grown === BASE_BUFFER_AHEAD_SECS &&
		!hiddenCapped &&
		!bufferLimited &&
		!constrained &&
		msSinceStall >= STABLE_AFTER_MS &&
		streamBandwidth > 0 &&
		estimatedBandwidth >= STABLE_BANDWIDTH_RATIO * streamBandwidth

	if (!stable) {
		return grown
	}

	return Math.min(
		MAX_BUFFER_AHEAD_SECS,
		Math.max(BASE_BUFFER_AHEAD_SECS, Math.floor(BUFFER_BUDGET_BITS / streamBandwidth / 30) * 30),
	)
}
