/* What the page records about the video, and the numbers read from it. */

export interface Sample {
	at: number
	time: number
	paused: boolean
	visible: boolean
	ready: number
	bufferEnd: number
	src: string
}

export interface Swap {
	to: string
	detaches: number
	atomicMoves: number
	end: Sample
	start: Sample
	grewTo: number
	stayedMs: number
}

export function read(video: HTMLVideoElement): Sample {
	const { buffered } = video

	return {
		at: performance.now(),
		time: video.currentTime,
		paused: video.paused,
		visible: document.visibilityState === 'visible',
		ready: video.readyState,
		bufferEnd: buffered.length > 0 ? buffered.end(buffered.length - 1) : 0,
		src: video.currentSrc,
	}
}

/** How far the playhead fell behind the wall clock between two moments: 0 when playback never stopped. */
export function lagMs(from: Sample, to: Sample): number {
	return Math.round(to.at - from.at - (to.time - from.time) * 1000)
}

export function between(samples: readonly Sample[], from: number, to: number): Sample[] {
	return samples.filter(({ at }) => at >= from && at <= to)
}

/** The longest the playhead stood still, in ms, as the 25 ms samples show it. */
export function longestFreeze(samples: readonly Sample[]): number {
	let longest = 0
	let since = { at: 0, time: Number.NaN }

	for (const sample of samples) {
		if (sample.time !== since.time) {
			since = sample
		}

		longest = Math.max(longest, sample.at - since.at)
	}

	return Math.round(longest)
}

export function longestFrameGap(frames: readonly number[], from: number, to: number): number {
	const shown = frames.filter((at) => at >= from && at <= to)
	const gaps = shown.slice(1).map((at, index) => at - (shown[index] ?? at))

	return Math.round(Math.max(0, ...gaps))
}

export interface SwapResult {
	to: string
	hostDetached: number
	hostMovedAtomically: number
	swapMs: number
	pausedAfter: boolean
	currentTime: number[]
	bufferEnd: number[]
	bufferGrewTo: number
	staySeconds: number
	readyState: number[]
	lagMs: number
	longestFreezeMs: number
	longestFrameGapMs: number
}

export function describeSwap(
	swap: Swap,
	samples: readonly Sample[],
	frames: readonly number[],
): SwapResult {
	const [from, to] = [swap.start.at - 1000, swap.start.at + 3000]
	const near = between(samples, from, to)
	const [first = swap.start] = near
	const last = near.at(-1) ?? swap.start

	return {
		to: swap.to,
		hostDetached: swap.detaches,
		hostMovedAtomically: swap.atomicMoves,
		swapMs: Math.round(swap.start.at - swap.end.at),
		pausedAfter: swap.start.paused,
		currentTime: [swap.end.time, swap.start.time],
		bufferEnd: [swap.end.bufferEnd, swap.start.bufferEnd],
		bufferGrewTo: swap.grewTo,
		staySeconds: Math.round(swap.stayedMs / 1000),
		readyState: [swap.end.ready, swap.start.ready],
		lagMs: lagMs(first, last),
		longestFreezeMs: longestFreeze(near),
		longestFrameGapMs: longestFrameGap(frames, from, to),
	}
}
