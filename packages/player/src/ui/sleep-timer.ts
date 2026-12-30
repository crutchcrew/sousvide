/*
 * The sleep timer: when playback stops by itself. Module state, so it outlives the player: a queue or
 * Autoplay advance is a ClientRouter navigation, and the next video gets a new `PlayerState`. A reload
 * drops it.
 */
import { formatMinutes } from '@sousvide/ui/format'
import { reactive } from '@sousvide/ui/reactive'

/** The timed stops on offer, in minutes: YouTube's presets. */
export const SLEEP_MINUTES = [10, 15, 20, 30, 45, 60]

const MINUTE_MS = 60_000

/** How often the deadline is checked, besides the video's `timeupdate`. */
const CHECK_MS = 1000

/** How long a due stop waits for the next page's player; past it, the viewer left the player for good. */
export const SLEEP_GRACE_MS = 60_000

/** Minutes until the stop, or the end of the video that plays. */
export type SleepChoice = number | 'end'

/** What the timer does to the player on the page. */
export interface SleepingPlayer {
	/** Sets the volume for a stop `remainingMs` away; `Infinity` for none. */
	fade: (remainingMs: number) => void
	/** Pauses; false while a load could still start the video again, and the timer then asks again. */
	stop: () => boolean
}

class SleepTimer {
	readonly #s = reactive<{ choice: SleepChoice | null; remainingMs: number }>({
		choice: null,
		remainingMs: Number.POSITIVE_INFINITY,
	})

	/** Wall clock: a throttled tab or a locked phone runs its timers late, but `Date.now()` stays right. */
	#deadline = Number.POSITIVE_INFINITY
	#interval: ReturnType<typeof setInterval> | undefined
	#player: SleepingPlayer | null = null
	/** An advance took the last player away, so another one is on its way. */
	#handedOver = false
	/** Since when a due stop waits for a player; null while none does. */
	#waitingSince: number | null = null
	readonly #listeners = new Set<() => void>()

	/** What the viewer picked; null when the timer is off. */
	public get choice(): SleepChoice | null {
		return this.#s.choice
	}

	/** What's left, for the settings row, in the language of `locale`. */
	public hint(locale: string): string {
		const { choice, remainingMs } = this.#s

		if (choice === null) {
			return 'Off'
		}

		return choice === 'end'
			? 'End of video'
			: formatMinutes(Math.max(1, Math.ceil(remainingMs / MINUTE_MS)), locale)
	}

	/** Starts the timer over with `choice`, or turns it off with null. */
	public set(choice: SleepChoice | null): void {
		this.#setDeadline(
			choice === null || choice === 'end'
				? Number.POSITIVE_INFINITY
				: Date.now() + choice * MINUTE_MS,
		)
		this.#s.choice = choice
		this.#s.remainingMs = this.#deadline - Date.now()
		// Another stop, or none: a fade towards the last one ends.
		this.#player?.fade(this.#s.remainingMs)
	}

	#setDeadline(deadline: number): void {
		clearInterval(this.#interval)
		this.#waitingSince = null
		this.#deadline = deadline

		if (Number.isFinite(deadline)) {
			this.#interval = setInterval(() => {
				this.check()
			}, CHECK_MS)
		}
	}

	/** Stops the player if the deadline has passed. */
	public check(): void {
		if (!Number.isFinite(this.#deadline)) {
			return
		}

		const remainingMs = this.#deadline - Date.now()
		this.#s.remainingMs = remainingMs

		if (this.#player === null) {
			this.#awaitPlayer()

			return
		}

		this.#player.fade(Math.max(0, remainingMs))

		if (remainingMs <= 0 && this.#player.stop()) {
			this.#finish()
		}
	}

	/** Drops a due stop that no player has come for. */
	#awaitPlayer(): void {
		const now = Date.now()

		if (now < this.#deadline) {
			return
		}

		// A page suspended during an advance may wake long after the deadline, with the player still to come.
		this.#waitingSince ??= this.#handedOver ? now : this.#deadline

		if (now - this.#waitingSince >= SLEEP_GRACE_MS) {
			this.set(null)
		}
	}

	/**
	 * The video ended, which is where "End of video" stops. It is due like a timed stop from here on: a
	 * load under way, as for a protocol switch, plays the last moments again.
	 */
	public videoEnded(): void {
		if (this.#s.choice === 'end') {
			this.#setDeadline(Date.now())
			this.check()
		}
	}

	/** Gives the timer the player on the page; returns the function that takes it away. */
	public attach(player: SleepingPlayer): () => void {
		// "End of video" that was still held meant the last player's video, not this one's.
		if (this.#s.choice === 'end' && Number.isFinite(this.#deadline)) {
			this.set(null)
		}

		// Before the player is there to be stopped: a stop nobody took in time is dropped.
		this.check()
		this.#player = player
		this.#handedOver = false
		this.#waitingSince = null
		this.check()

		return () => {
			if (this.#player === player) {
				this.#player = null
			}
		}
	}

	/** An advance is on its way: a stop from here on is the next player's, not this one's, which has ended. */
	public handOver(): void {
		this.#player = null
		this.#handedOver = true
	}

	/** Calls `listener` every time the timer stops playback, until the returned function removes it. */
	public onStop(listener: () => void): () => void {
		this.#listeners.add(listener)

		return () => {
			this.#listeners.delete(listener)
		}
	}

	#finish(): void {
		this.set(null)

		for (const listener of this.#listeners) {
			listener()
		}
	}
}

export const sleepTimer = new SleepTimer()
