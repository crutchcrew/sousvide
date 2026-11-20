interface Timer {
	id?: ReturnType<typeof setInterval>
}

/**
 * Counts down from `seconds` for a rate-limited Try again button, calling `onTick` with the whole
 * seconds left: at once, then every second until it reaches 0. A null wait is 0 at once. The
 * remaining time comes from a deadline rather than from counting ticks, so a throttled background
 * tab shows the right number when it wakes. Returns the stop function.
 */
export function startCountdown(
	seconds: number | null,
	onTick: (secondsLeft: number) => void,
): () => void {
	const deadline = Date.now() + (seconds ?? 0) * 1000
	const timer: Timer = {}

	function left(): number {
		return Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
	}

	function stop(): void {
		clearInterval(timer.id)
	}

	onTick(left())

	if (left() > 0) {
		timer.id = setInterval(() => {
			const secondsLeft = left()
			onTick(secondsLeft)

			if (secondsLeft === 0) {
				stop()
			}
		}, 1000)
	}

	return stop
}
