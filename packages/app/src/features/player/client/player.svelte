<script lang="ts">
	import { LoaderCircle } from '@lucide/svelte'
	import type { Chapter } from '@sousvide/player/chapters'
	import { pictureBox } from '@sousvide/player/engine/captions'
	import { nativeCaptions } from '@sousvide/player/engine/native-captions'
	import { untrack, type Snippet } from 'svelte'

	import type { SponsorBlockPreferences } from '#/lib/sponsorblock'
	import type { VideoType } from '#/lib/video-type'

	import type { WatchVideo } from '../api'
	import { ambient as ambientGlow } from './ambient'
	import { isCaptionTarget } from './caption-drag'
	import ControlBar from './controls/control-bar.svelte'
	import SeekBar from './controls/seek-bar.svelte'
	import { holdSpeed } from './hold-speed'
	import { keyboard } from './keyboard'
	import { mediaSession } from './media-session'
	import Captions from './overlays/captions.svelte'
	import PlayPauseIndicator from './overlays/play-pause-indicator.svelte'
	import SeekIndicator from './overlays/seek-indicator.svelte'
	import SpeedIndicator from './overlays/speed-indicator.svelte'
	import { PlayerState, setPlayerContext } from './player.state'
	import { lockPageScroll } from './scroll-lock'
	import { listenForSeek } from './seek-request'
	import type { SeekBarMarker } from './sponsorblock-segments'
	import SponsorBlock from './sponsorblock.svelte'
	import { swipeDown } from './swipe-down'
	import { tapSeek } from './tap-seek'
	import { patchWatch } from './watch-parts'

	interface Props {
		videoId: string
		type: VideoType
		title: string
		poster: string
		/** Light the page around the player with color sampled from the video. */
		ambient?: boolean
		/**
		 * When true, sends `PATCH /api/watch/<videoId>` with `played` once when the video first starts
		 * playing. False for a signed-out viewer, who would only get a 401.
		 */
		recordHistory?: boolean
		/** Account users persist to the server; guests keep browser positions. */
		isAuthenticated?: boolean
		savePosition?: boolean
		progress?: number | null
		/** Seconds the left/right arrow keys skip. */
		seekStep?: number
		/** The saved autoplay preference of a signed-in viewer; guests keep theirs in the browser. */
		autoplay?: boolean
		quality?: string
		cellularQuality?: string
		minimumQuality?: string
		playbackDiagnostics?: boolean
		/** What to draw and prompt for per SponsorBlock category; null turns SponsorBlock off (instance or viewer). */
		sponsorblock?: SponsorBlockPreferences | null
		/** Keep SponsorBlock segments off the seek bar until it is hovered, focused or dragged. */
		segmentsOnHover?: boolean
		/** Public mode, anonymous: the signed ticket `/player/*` requires. */
		ticket?: string | null
		chapters?: readonly Chapter[]
		/** The frames the seek bar previews, from the watch document. */
		storyboard?: WatchVideo['storyboard']
		/** The video's caption tracks, from the watch document. */
		captions?: WatchVideo['captions']
		class?: string
		/** Extra overlays above the control bar. */
		children?: Snippet
	}

	let {
		videoId,
		type,
		title,
		poster,
		ambient = true,
		recordHistory = false,
		isAuthenticated = false,
		savePosition = true,
		progress = null,
		seekStep = 10,
		autoplay = false,
		quality = 'auto',
		cellularQuality = 'auto',
		minimumQuality = '144p',
		playbackDiagnostics = false,
		sponsorblock = null,
		segmentsOnHover = false,
		ticket = null,
		chapters = [],
		storyboard = null,
		captions = [],
		class: className,
		children,
	}: Props = $props()

	// The step is fixed for the player's lifetime.
	// svelte-ignore state_referenced_locally
	const player = setPlayerContext(
		new PlayerState({
			seekStep,
			station: type === 'station',
			live: type === 'livestream',
			ambient,
			quality,
			cellularQuality,
			minimumQuality,
			playbackDiagnostics,
			localPosition: !isAuthenticated && savePosition,
			ticket,
			chapters,
			storyboard,
			// A live stream's cues are still being written and its clock is not the transcript's.
			captions: type === 'livestream' || type === 'station' ? [] : captions,
			sponsorblock: sponsorblock !== null && type !== 'livestream' && type !== 'station',
			resumePosition: savePosition && progress !== null ? { videoId, seconds: progress } : null,
		}),
	)

	let root: HTMLElement | undefined = $state()

	let video: HTMLVideoElement | undefined = $state()

	// The tap surface over the picture.
	let surface: HTMLElement | undefined = $state()

	// The picture's aspect ratio: 16:9 until the video says otherwise.
	let ratio = $state(16 / 9)

	// The video element's box: the picture is the largest `ratio` box that fits it.
	let areaWidth = $state(0)

	let areaHeight = $state(0)

	// SponsorBlock ranges for the seek bar, filled in by the SponsorBlock layer once segments arrive.
	let sponsorblockMarkers = $state.raw<SeekBarMarker[]>([])

	const glowWidth = $derived(Math.min(areaWidth, areaHeight * ratio))

	const picture = $derived(pictureBox(areaWidth, areaHeight, ratio))

	$effect(() => (player.inPageFullscreen ? lockPageScroll() : undefined))

	// Comment timestamps jump the player from elsewhere on the page.
	$effect(() => listenForSeek(player, () => root))

	// oxlint-disable-next-line eslint/func-style
	const startTime = () => {
		const value = new URLSearchParams(location.search).get('t')

		if (value === null || value.trim() === '') {
			return
		}

		const seconds = Number(value)

		return Number.isFinite(seconds) ? seconds : undefined
	}

	function persistProgress(element: HTMLVideoElement) {
		if (!isAuthenticated || !savePosition || type === 'livestream' || type === 'station') {
			return
		}

		const id = videoId
		let started = false
		let disposed = false
		let sending = false
		let lastSent = -Infinity
		let pending: number | null = null

		// Null when nothing worth sending: not started, live, or within a second of the last send
		// (repeated pause/hidden events).
		// oxlint-disable-next-line eslint/func-style
		const snapshot = () => {
			if (!started || player.live || !Number.isFinite(element.currentTime)) {
				return null
			}

			const seconds = Math.max(0, element.currentTime)

			return Math.abs(seconds - lastSent) < 1 ? null : seconds
		}

		async function drain() {
			if (sending || disposed) {
				return
			}

			sending = true

			try {
				while (pending !== null) {
					if (disposed) {
						break
					}

					const seconds = pending
					pending = null
					// oxlint-disable-next-line eslint/no-await-in-loop
					await patchWatch(id, { progress: seconds })
				}
			} finally {
				sending = false
			}
		}

		function save() {
			const seconds = snapshot()

			if (seconds === null) {
				return
			}

			lastSent = seconds
			pending = seconds
			// oxlint-disable-next-line eslint/no-void
			void drain()
		}

		function onPlaying() {
			started = true
		}

		/* The page is going away: send now, without waiting for a request in flight. */
		function beacon() {
			const seconds = snapshot()

			if (seconds === null) {
				return
			}

			lastSent = seconds
			pending = null
			// oxlint-disable-next-line eslint/no-void
			void patchWatch(id, { progress: seconds })
		}

		// Mobile browsers often skip `pagehide` when the tab is backgrounded or killed.
		function onVisibilityChange() {
			if (document.visibilityState === 'hidden') {
				beacon()
			}
		}

		const timer = setInterval(() => {
			if (
				!element.paused &&
				!element.ended &&
				element.readyState >= 3 &&
				element.playbackRate > 0 &&
				!player.busy
			) {
				save()
			}
		}, 10_000)

		element.addEventListener('playing', onPlaying)
		element.addEventListener('pause', save)
		element.addEventListener('ended', save)
		window.addEventListener('pagehide', beacon)
		document.addEventListener('visibilitychange', onVisibilityChange)

		return () => {
			beacon()
			disposed = true
			clearInterval(timer)
			element.removeEventListener('playing', onPlaying)
			element.removeEventListener('pause', save)
			element.removeEventListener('ended', save)
			window.removeEventListener('pagehide', beacon)
			document.removeEventListener('visibilitychange', onVisibilityChange)
		}
	}

	// Fires at most once per video: the listener goes away with the first `playing`.
	function recordOnFirstPlay(element: HTMLVideoElement) {
		if (!recordHistory) {
			return
		}

		const id = videoId

		function onPlaying() {
			// oxlint-disable-next-line eslint/no-void
			void patchWatch(id, { played: true })
		}

		element.addEventListener('playing', onPlaying, { once: true })

		return () => element.removeEventListener('playing', onPlaying)
	}
</script>

<div class={['relative h-full w-full', className]}>
	<div
		bind:this={root}
		role="region"
		aria-label={title}
		tabindex="-1"
		data-fullscreen={player.fullscreen}
		data-inpage={player.inPageFullscreen}
		data-idle={player.idle}
		onpointermove={(event) => {
			// Keep the controls awake during mouse drags. Showing them during touch drags can lift the block.
			if (event.pointerType !== 'mouse' && isCaptionTarget(event.target)) return
			player.wake()
		}}
		onpointerdown={(event) => {
			// Mouse hover already wakes the controls. A touch on captions would lift them under the finger.
			if (isCaptionTarget(event.target)) return
			// A touch on the picture while the controls are hidden is a tap or the first half of a double
			// tap: the tap gesture decides, so a seek doesn't reveal them. Everything else wakes them.
			if (event.pointerType !== 'mouse' && event.target === surface && player.controlsHidden) {
				return
			}

			player.wake()
		}}
		class={[
			'relative size-full outline-none data-[fullscreen=true]:bg-scrim',
			// Where the Fullscreen API is missing (iPhone) the root fills the viewport itself; `fixed inset-0`
			// rather than a dvh height, so WebKit's toolbar resizing does not make the picture jump.
			'data-[inpage=true]:fixed data-[inpage=true]:inset-0 data-[inpage=true]:z-50',
			/*
			 * Only the 3px seek track strip sits below the picture; a station keeps the strip empty so its picture
			 * is the same size as any video's. On touch the row sits --lift
			 * (8px) higher, so the 30px seek strip (10px above the track, up to the buttons' hit areas) can
			 * reach 20px below it. Inline that reaches into the page under the player, which doesn't clip it.
			 * In fullscreen the screen edge is right under the track, so --rest raises the track (and the
			 * row with it) by the 17px the strip needs below it, or the bottom safe area if that is more.
			 */
			'[--strip:3px]',
			// The lift and rest make room for the seek strip's hit area, which a station doesn't have.
			type !== 'station' &&
				'pointer-coarse:[--lift:8px] pointer-coarse:data-[fullscreen=true]:[--rest:max(17px,env(safe-area-inset-bottom))]',
		]}
		{@attach (element) => {
			// Remount only for a new element or video: `mount` reads state (the seek range moves on every
			// tick while live), which must not tear the engine down.
			const [el, id] = [video, videoId]
			return el ? untrack(() => player.mount(el, element, id, startTime())) : undefined
		}}
		style:--ar={ratio}
		{@attach keyboard(player)}
		{@attach mediaSession(player)}
	>
		{#if player.ambientLight && !player.pip}
			<!-- Sized and placed like the rendered picture (the video's own aspect ratio, 16:9 until it is
			     known), not the full player width. Below every in-flow element, so the glow lights the page
			     without washing over its text. Hidden during picture-in-picture, when the picture is not on
			     the page. Clipped at the player's sides: the scaled bloom of a full-width picture reaches
			     past the viewport, and iOS Safari zooms the page out to fit it (body's clip doesn't stop
			     that), leaving an empty strip beside the page. Above and below it still spills. -->
			<div
				class="pointer-events-none absolute inset-x-0 top-0 hidden h-[calc(100%-var(--strip))] items-center justify-center overflow-x-clip dark:flex"
			>
				<div
					aria-hidden="true"
					class="group/glow pointer-events-none relative -z-10 aspect-(--ar) w-(--glow-width)"
					style:--glow-width="{glowWidth}px"
					{@attach ambientGlow(video)}
				>
					<!-- Outer bloom: bigger, softer, more saturated. -->
					<canvas
						width="24"
						height="14"
						class="absolute inset-0 size-full scale-[1.2] opacity-0 blur-[76px] brightness-[1.2] saturate-[1.38] transition-opacity duration-slower ease-out-expo group-data-[glow=sampled]/glow:opacity-[0.21]"
					></canvas>
					<!-- Inner glow: hugs the player, carries the color. -->
					<canvas
						width="24"
						height="14"
						class="absolute inset-0 size-full scale-[1.05] opacity-0 blur-[40px] brightness-[1.12] saturate-[1.15] transition-opacity duration-slower ease-out-expo group-data-[glow=sampled]/glow:opacity-35"
					></canvas>
					<!-- Stays mounted so the first sampled frame crossfades in rather than cutting. -->
					<img
						src={poster}
						alt=""
						class="absolute inset-0 size-full scale-[1.05] object-cover opacity-[0.1925] blur-[40px] saturate-[1.15] transition-opacity duration-slower ease-out-expo group-data-[glow=sampled]/glow:opacity-0"
					/>
				</div>
			</div>
		{/if}

		<img
			src={poster}
			alt=""
			aria-hidden="true"
			class="absolute inset-x-0 top-0 h-[calc(100%-var(--strip))] w-full object-contain"
			hidden={player.status !== 'loading'}
		/>

		<video
			bind:this={video}
			playsinline
			class="absolute inset-x-0 top-0 h-[calc(100%-var(--strip))] w-full"
			bind:clientWidth={areaWidth}
			bind:clientHeight={areaHeight}
			onloadedmetadata={(event) => {
				const { videoWidth, videoHeight } = event.currentTarget
				if (videoWidth && videoHeight) ratio = videoWidth / videoHeight
			}}
			{@attach recordOnFirstPlay}
			{@attach persistProgress}
			{@attach nativeCaptions(player)}
		></video>

		<!-- Click plays or pauses, double-click toggles fullscreen, press and hold plays at 2x. On touch, a slide during the hold sets the speed and a swipe down leaves fullscreen. On the left and right side a second tap seeks instead. Keys are handled page-wide. -->
		<button
			bind:this={surface}
			type="button"
			tabindex="-1"
			aria-label="Play or pause"
			data-controls-hidden={player.controlsHidden}
			data-fullscreen={player.fullscreen}
			{@attach holdSpeed(player)}
			{@attach swipeDown(player)}
			{@attach tapSeek(player)}
			class="absolute inset-x-0 top-0 bottom-(--strip) cursor-default touch-pan-y select-none [-webkit-touch-callout:none] data-[controls-hidden=true]:cursor-none data-[fullscreen=true]:touch-none"
		></button>

		<Captions {picture} />

		<SeekIndicator />
		<PlayPauseIndicator />
		<SpeedIndicator />

		{#if sponsorblock && type !== 'livestream' && type !== 'station'}
			<SponsorBlock {videoId} {video} choices={sponsorblock} bind:markers={sponsorblockMarkers} />
		{/if}

		{#if player.busy}
			<div
				class="pointer-events-none absolute inset-x-0 top-0 bottom-(--strip) z-10 flex items-center justify-center"
			>
				<LoaderCircle class="size-10 animate-spin text-on-media" aria-label="Loading" />
			</div>
		{/if}

		{#if player.error}
			<div
				role="alert"
				class="absolute inset-x-0 top-0 z-10 bg-destructive px-3 py-2 text-body text-destructive-foreground"
			>
				{player.error}
			</div>
		{/if}

		<ControlBar {autoplay} {isAuthenticated}>
			{#if type !== 'station'}<SeekBar markers={sponsorblockMarkers} {segmentsOnHover} />{/if}
		</ControlBar>

		{@render children?.()}
	</div>
</div>
