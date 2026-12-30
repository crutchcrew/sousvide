import type { Playhead } from '#/lib/playhead'

import type { ChatItem, ChatPage } from '../shared/chat'
import { ChatFeed } from './chat-feed'
import { addItems } from './chat-lines'

/** How far ahead of the playhead the messages are fetched. */
const AHEAD_MS = 15_000

/** A jump forward past this starts over; a shorter one shows what it skipped. */
const JUMP_MS = 60_000

/** An engine may correct its clock by a fraction of a second. Only more than this is a seek back. */
const JITTER_MS = 1000

/** How much faster than its rate a player may seem to play. Getting further between two reports is a seek forward. */
const RATE_MARGIN = 1.25

/** A playing player reports several times a second, so a longer silence is a stall. */
const REPORT_MS = 1000

/** How far ahead of its rate a player may get, as neither clock is exact. */
const SLACK_MS = 250

/** Seeks forward are one jump until this much has been played after the last of them. */
const SETTLED_MS = 5000

function offsetOf(item: ChatItem): number {
	return item.offsetMs ?? 0
}

/**
 * The chat of a past stream. It has no clock of its own: every `follow` shows the messages the player
 * has reached and asks for the next page when they run short, so a paused player asks for nothing.
 */
export class ReplayChat extends ChatFeed {
	/** Fetched, and not reached yet; oldest first. */
	#ahead: ChatItem[] = []

	/** The offset the pages reach to; null before the first one. */
	#fetchedTo: number | null = null

	/** Unix milliseconds until which a page that got no further holds up the next one. */
	#idleUntil = 0

	/** The time the messages on screen belong to. */
	#timeMs: number | null = null

	/** The furthest time shown since the last restart, so small steps back add up to a seek. */
	#shownToMs = 0

	/** Unix milliseconds of when the player got to `#timeMs`. */
	#movedAt = 0

	/** How far the jump that is under way skipped, so small steps forward add up to one. Playback doesn't count. */
	#skippedMs = 0

	/** How much was played since the last step of that jump. */
	#playedMs = 0

	/** What is left of `SLACK_MS`: the steps of a drag use it up, and playback gets it back. */
	#slackMs = SLACK_MS

	/** The player's time, which moves on while nobody can see the chat. */
	#playerMs: number | null = null

	#paused = true

	/** The speed it plays at, 0 while paused. */
	#rate = 0

	/** That speed as of the report before. */
	#rateBefore = 0

	public follow({ seconds, paused, rate }: Omit<Playhead, 'videoId'>): void {
		this.#rateBefore = this.#rate
		this.#rate = paused ? 0 : rate
		this.#paused = paused
		this.#playerMs = seconds * 1000

		/* It stood still while paused, so none of that time counts as played. */
		if (this.#rateBefore === 0 && this.#playerMs === this.#timeMs) {
			this.#movedAt = Date.now()
		}

		/* Out of sight `#timeMs` stays, so coming back is a seek like any other. */
		if (this.active) {
			this.#moveTo(this.#playerMs)
		}
	}

	protected resumed(): void {
		if (this.#playerMs !== null) {
			this.#moveTo(this.#playerMs)
		}
	}

	protected received({ items, waitMs }: ChatPage, anew: boolean, timeMs: number | null): void {
		/* Asked for past what was fetched, so deletions in between may be missing. */
		if (anew && this.#fetchedTo !== null && (timeMs ?? 0) > this.#fetchedTo) {
			this.#clear()
		}

		this.#ahead = [...this.#ahead, ...items].toSorted((a, b) => offsetOf(a) - offsetOf(b))

		const last = this.#ahead.at(-1)

		/* A page that got further may be followed at once; one that didn't waits as long as it was told to. */
		if (last !== undefined && offsetOf(last) > (this.#fetchedTo ?? -1)) {
			this.#fetchedTo = offsetOf(last)
			this.nextAt = 0
		} else {
			this.#idleUntil = Date.now() + waitMs
		}
	}

	protected settled(): void {
		if (this.#timeMs !== null) {
			this.#moveTo(this.#timeMs)
		}
	}

	#moveTo(timeMs: number): void {
		const last = this.#timeMs

		if (last !== null && last !== timeMs) {
			this.#trackJump(last, timeMs)

			if (timeMs < this.#shownToMs - JITTER_MS || this.#skippedMs > JUMP_MS + SLACK_MS) {
				this.#restart()
			}
		}

		if (last !== timeMs) {
			this.#timeMs = timeMs
			this.#movedAt = Date.now()
		}

		this.#shownToMs = Math.max(this.#shownToMs, timeMs)

		const next = this.#ahead.findIndex((item) => offsetOf(item) > timeMs)
		const count = next === -1 ? this.#ahead.length : next

		if (count > 0) {
			this.setLines(addItems(this.lines, this.#ahead.slice(0, count)))
			this.#ahead = this.#ahead.slice(count)
		}

		if (
			!this.#paused &&
			(this.#fetchedTo === null || this.#fetchedTo < timeMs + AHEAD_MS) &&
			Date.now() >= Math.max(this.nextAt, this.#idleUntil)
		) {
			// oxlint-disable-next-line eslint/no-void -- `load` never rejects.
			void this.load(timeMs)
		}
	}

	/** Adds a seek forward to the jump, and ends the jump once the player has played on for a while. */
	#trackJump(last: number, timeMs: number): void {
		const elapsed = Math.min(Date.now() - this.#movedAt, REPORT_MS)
		/* The report that comes with a pause still ends some playback. */
		const rate = Math.max(this.#rateBefore, this.#rate)
		const played = elapsed * rate
		const playable = rate === 0 ? 0 : played * RATE_MARGIN + this.#slackMs
		const moved = timeMs - last

		if (moved > playable) {
			/* The last report came a while before the seek, so some of the way was played, unless it stalled. */
			this.#skippedMs += elapsed < REPORT_MS ? moved - played : moved
			this.#playedMs = 0
			this.#slackMs = 0

			return
		}

		this.#slackMs = Math.min(SLACK_MS, playable - Math.max(0, moved))
		/* A step back takes off what it undoes, so moving the seek bar back and forth adds up to nothing. */
		this.#skippedMs = Math.max(0, this.#skippedMs + Math.min(0, moved))
		this.#playedMs += Math.max(0, moved)

		if (this.#playedMs >= SETTLED_MS) {
			this.#skippedMs = 0
		}
	}

	/** From the first token again: the only one that opens at any time of the video. */
	#restart(): void {
		this.cancel()
		this.cursor = this.firstCursor
		this.#idleUntil = 0
		this.#shownToMs = 0
		this.#skippedMs = 0
		this.#clear()
	}

	#clear(): void {
		this.#fetchedTo = null
		this.#ahead = []
		this.setLines([])
	}
}
