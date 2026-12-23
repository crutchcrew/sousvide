<!--
  SponsorBlock in the player: takes the video's segments (they arrive with its playback), draws them on
  the seek bar, drives the prompt engine from the video's events, and shows the one notice slot above
  the control bar (skip or mute button, jump to highlight) and the exclusive-access badge. It lives
  inside the player root, so it works in fullscreen.
-->
<script lang="ts">
	import { getPlayerContext, Player } from '@sousvide/player'
	import { untrack } from 'svelte'

	import {
		SPONSORBLOCK_CATEGORY_INFO,
		type SponsorBlockPreferences,
		type SponsorBlockSegment,
	} from '#/lib/sponsorblock'

	import SponsorBlockNotice from './sponsorblock-notice.svelte'
	import {
		hasExclusiveAccessLabel,
		prepareSegments,
		readDuration,
		seekBarMarkers,
		type PreparedSegment,
	} from './sponsorblock-segments'
	import {
		acceptMute,
		evaluateSkip,
		INITIAL_SKIP_STATE,
		type SkipResult,
	} from './sponsorblock-skip'
	import { fetchWatchParts, segmentsOf } from './watch-parts'

	interface Props {
		videoId: string
		/** The video's segments, as they came with its playback. */
		segments: SponsorBlockSegment[]
		/** The lookup missed the server's time budget, so the segments are asked for again once the video plays. */
		late: boolean
		choices: SponsorBlockPreferences
	}

	let { videoId, segments: given, late, choices }: Props = $props()

	const player = getPlayerContext()

	const video = $derived(player.video)

	/** How long the exclusive-access badge stays. */
	const BADGE_MS = 5000

	/** The segments asked for again after a late lookup; null until they come. */
	let asked = $state.raw<SponsorBlockSegment[] | null>(null)

	/* Never for live: a live bar is a moving window, and its segments would be for another time. */
	const segments = $derived(player.live ? [] : (asked ?? given))

	let duration = $state(0)

	let prompt = $state.raw<SkipResult['prompt']>(null)

	let highlight = $state.raw<PreparedSegment | null>(null)

	let badge = $state(false)

	const prepared = $derived(prepareSegments(segments, choices, duration))

	const markers = $derived(seekBarMarkers(prepared))

	/*
	 * After playback starts, so the page still makes one request before it. Asking for `segments`
	 * alone waits for the lookup, which kept running; any failure leaves the video without segments.
	 */
	$effect(() => {
		if (!late) {
			return
		}

		const id = videoId
		let cancelled = false

		const off = player.on('firstplaying', () => {
			fetchWatchParts(id, ['segments'])
				.then((document) => {
					if (!cancelled) {
						asked = segmentsOf(document).segments
					}
				})
				.catch(() => null)
		})

		return () => {
			cancelled = true
			off()
		}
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

		skipState = INITIAL_SKIP_STATE
		prompt = null
		highlight = null
		asked = null
		badge = false
		// Not the element's, which still has the old video's until the new one reports its own.
		duration = 0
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

{#each markers as marker (marker.id)}
	<Player.ProgressBarSegment
		start={marker.start}
		end={marker.point ? marker.start : marker.end}
		label={SPONSORBLOCK_CATEGORY_INFO[marker.category].label}
		color="var(--segment)"
	/>
{/each}

<SponsorBlockNotice
	{prompt}
	{highlight}
	{badge}
	onprompt={actOnPrompt}
	onhighlight={jumpToHighlight}
/>
