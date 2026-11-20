<!--
  SponsorBlock in the player: takes the video's segments from the player (they arrive with its playback), drives the prompt engine from the
  video's events, and shows the one notice slot above the control bar (skip or mute button, jump to
  highlight) and the exclusive-access badge. It lives inside the player root, so it works in fullscreen.
-->
<script lang="ts">
	import { untrack } from 'svelte'

	import type { SponsorBlockPreferences } from '#/lib/sponsorblock'

	import { getPlayerContext } from './player.state'
	import SponsorBlockNotice from './sponsorblock-notice.svelte'
	import {
		hasExclusiveAccessLabel,
		prepareSegments,
		readDuration,
		seekBarMarkers,
		type PreparedSegment,
		type SeekBarMarker,
	} from './sponsorblock-segments'
	import {
		acceptMute,
		evaluateSkip,
		INITIAL_SKIP_STATE,
		type SkipResult,
	} from './sponsorblock-skip'

	interface Props {
		videoId: string
		video: HTMLVideoElement | undefined
		choices: SponsorBlockPreferences
		/** What the seek bar draws, for the parent to hand to it. */
		markers?: SeekBarMarker[]
	}

	let { videoId, video, choices, markers = $bindable([]) }: Props = $props()

	const player = getPlayerContext()

	/** How long the exclusive-access badge stays. */
	const BADGE_MS = 5000

	/* Never for live: a live bar is a moving window, and its segments would be for another time. */
	const segments = $derived(player.live ? [] : player.segments)

	let duration = $state(0)

	let prompt = $state.raw<SkipResult['prompt']>(null)

	let highlight = $state.raw<PreparedSegment | null>(null)

	let badge = $state(false)

	const prepared = $derived(prepareSegments(segments, choices, duration))

	$effect(() => {
		markers = seekBarMarkers(prepared)
	})

	/* Engine state lives outside reactivity: it changes on every tick and nothing renders from it. */
	let skipState = INITIAL_SKIP_STATE

	/* Playback evaluation; `seeking` is synchronous, unlike the event, so a task queued before a seek can't read it as playing on. */
	function tick() {
		if (video && !video.seeking) {
			run()
		}
	}

	function run() {
		if (!video || prepared.length === 0 || !Number.isFinite(video.duration)) {
			return
		}

		const result = evaluateSkip({
			time: video.currentTime,
			duration: video.duration,
			segments: prepared,
			muted: video.muted,
			volume: video.volume,
			state: skipState,
		})

		const { state, mute } = result
		skipState = state

		/* Only a change of segment re-renders the notice; ticks arrive four times a second. */
		const { prompt: nextPrompt, highlight: nextHighlight } = result

		if (prompt?.segment.id !== nextPrompt?.segment.id) {
			prompt = nextPrompt
		}

		if (highlight?.id !== nextHighlight?.id) {
			highlight = nextHighlight
		}

		if (mute !== null) {
			video.muted = mute
		}
	}

	function actOnPrompt() {
		if (!prompt || !video) {
			return
		}

		if (prompt.segment.action === 'mute') {
			const accepted = acceptMute(skipState, prompt.segment, {
				muted: video.muted,
				volume: video.volume,
			})

			skipState = accepted.state
			video.muted = accepted.mute
			run()

			return
		}

		player.seekTo(prompt.to)
		run()
	}

	function jumpToHighlight() {
		if (highlight) {
			player.seekTo(highlight.start)
		}
	}

	/* A different video starts from nothing, so the old one's prompts can't carry over. */
	$effect(() => {
		// oxlint-disable-next-line eslint/no-unused-expressions -- Read to rerun the effect for a new video.
		videoId

		untrack(() => {
			skipState = INITIAL_SKIP_STATE
			prompt = null
			highlight = null
			duration = video ? readDuration(video) : 0
		})
	})

	/* A new set of segments (or new choices) is evaluated at once, so a prompt for the current position shows without waiting for playback. */
	$effect(() => {
		if (prepared.length > 0) {
			untrack(run)
		}
	})

	/* The badge shows once, as the labels arrive. */
	$effect(() => {
		if (hasExclusiveAccessLabel(segments, choices)) {
			badge = true
			const hide = setTimeout(() => (badge = false), BADGE_MS)

			return () => clearTimeout(hide)
		}
	})

	$effect(() => {
		if (!video) {
			return
		}

		const element = video
		duration = readDuration(element)

		const handlers = {
			durationchange: () => (duration = readDuration(element)),
			timeupdate: tick,
			volumechange: tick,
			playing: tick,
			seeking: run,
		}

		for (const [name, handler] of Object.entries(handlers)) {
			element.addEventListener(name, handler)
		}

		return () => {
			for (const [name, handler] of Object.entries(handlers)) {
				element.removeEventListener(name, handler)
			}
		}
	})
</script>

<SponsorBlockNotice
	{prompt}
	{highlight}
	{badge}
	onprompt={actOnPrompt}
	onhighlight={jumpToHighlight}
/>
