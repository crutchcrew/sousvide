/** The accessible name of the sidebar's Live badge. */
export function liveCountLabel(count: number): string {
	return `${count} ${count === 1 ? 'channel' : 'channels'} live`
}

/** Whether a refresh is due: nothing counted yet, or at least `minGapMs` since the last attempt. */
export function isLiveCountDue(now: number, lastAttempt: number | null, minGapMs: number): boolean {
	return lastAttempt === null || now - lastAttempt >= minGapMs
}

/** The live-channel count a page declares in `data-live-channels`, or null if it has none. */
export function pageLiveCount(element: { dataset: DOMStringMap } | null): number | null {
	const declared = element?.dataset.liveChannels

	if (declared === undefined || declared === '') {
		return null
	}

	const count = Number(declared)

	return Number.isInteger(count) && count >= 0 ? count : null
}
