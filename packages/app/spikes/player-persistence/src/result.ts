/* The saved result of a run. */
import {
	between,
	describeSwap,
	lagMs,
	longestFrameGap,
	longestFreeze,
	read,
	type Sample,
} from './measure'
import { frames, samples, spike, swaps, visibility } from './spike'

/* The first time the page was hidden after the navigations, until it was shown again. */
function describeLock(video: HTMLVideoElement) {
	const hidden = visibility.find(({ visible }) => !visible)
	const shown = visibility.find(({ visible, clock }) => visible && clock >= (hidden?.clock ?? 0))

	if (!hidden || !shown) {
		return null
	}

	const hiddenSeconds = (shown.clock - hidden.clock) / 1000

	return {
		hiddenSeconds,
		longEnough: hiddenSeconds >= 30,
		atLock: hidden.video,
		atUnlock: shown.video,
		tenSecondsLater: read(video),
	}
}

function describeSource(video: HTMLVideoElement) {
	const source = spike.sources.at(-1)

	return {
		type: source?.type,
		created: spike.sources.length,
		state: source?.source.readyState,
		sourceElements: video.querySelectorAll('source').length,
	}
}

/** The run as the JSON to save. */
export function describeRun(
	video: HTMLVideoElement,
	{ first, last, requests }: { first: Sample; last: Sample; requests: number[] },
): string {
	// Up to the end of the navigations: a lock test after them is described on its own.
	const played = between(samples, first.at, last.at)
	const steadyUntil = first.at + 6500

	const result = {
		label: spike.options.get('label'),
		userAgent: navigator.userAgent,
		moveBefore: { native: spike.nativeMoveBefore, used: 'moveBefore' in Element.prototype },
		viewTransitions: 'startViewTransition' in document,
		host: spike.options.get('host') ?? 'persist',
		muted: video.muted,
		mediaSource: describeSource(video),
		sameElement: document.querySelector('video') === video && video.isConnected,
		sameSource: first.src.startsWith('blob:') && played.every(({ src }) => src === first.src),
		// A hidden tab throttles timers and drops the view transition: such a run says nothing about a visible one.
		hiddenSamples: played.filter(({ visible }) => !visible).length,
		pausedSamples: played.filter(({ paused }) => paused).length,
		wentBack: played.some(({ time }, index) => time < (played[index - 1]?.time ?? 0)),
		run: {
			seconds: (last.at - first.at) / 1000,
			currentTime: [first.time, last.time],
			lagMs: lagMs(first, last),
			bufferEnd: [first.bufferEnd, last.bufferEnd],
			videoSegmentsByPhase: requests,
		},
		steady: {
			longestFreezeMs: longestFreeze(between(samples, first.at, steadyUntil)),
			longestFrameGapMs: longestFrameGap(frames, first.at, steadyUntil),
		},
		swaps: swaps.map((swap) => describeSwap(swap, samples, frames)),
		lock: describeLock(video),
		events: spike.events,
	}

	return JSON.stringify(result, null, '\t')
}
