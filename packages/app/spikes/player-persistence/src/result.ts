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
import { frames, samples, spike, swaps } from './spike'

/* How long the screen was locked, and about one sample a second from just before it on. */
function describeLock(video: HTMLVideoElement) {
	const [locked, unlocked] = ['page hidden', 'page visible'].map(
		(name) => spike.events.find(([, event]) => event === name)?.[0],
	)

	if (locked === undefined || unlocked === undefined) {
		return null
	}

	return {
		hiddenSeconds: (unlocked - locked) / 1000,
		samples: samples.filter(({ at }) => at > locked - 500).filter((_, index) => index % 40 === 0),
		final: read(video),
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
		sameSource: first.src.startsWith('blob:') && samples.every(({ src }) => src === first.src),
		// A hidden tab throttles timers and drops the view transition: such a run says nothing about a visible one.
		hiddenSamples: samples.filter(({ visible }) => !visible).length,
		pausedSamples: samples.filter(({ paused }) => paused).length,
		wentBack: samples.some(({ time }, index) => time < (samples[index - 1]?.time ?? 0)),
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
