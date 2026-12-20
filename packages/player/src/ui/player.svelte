<script lang="ts">
	import { LoaderCircle } from '@lucide/svelte'
	import { untrack, type Snippet } from 'svelte'

	import type { PlayerBackend } from '../backend'
	import { pictureBox } from '../engine/captions'
	import type { DiagnosticsListener } from '../engine/diagnostics'
	import type { ResumePosition } from '../engine/engine'
	import { nativeCaptions } from '../engine/native-captions'
	import type { TranscriptCue, TranscriptTrack } from '../transcript'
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
	import { PlayerState, setPlayerContext, type StoryboardSource } from './player.state'
	import { lockPageScroll } from './scroll-lock'
	import { swipeDown } from './swipe-down'
	import { tapSeek } from './tap-seek'

	interface Props {
		videoId: string
		title: string
		poster: string
		/** Everything the engine asks the server. */
		backend: PlayerBackend
		/** Expected before the engine knows, so a live stream never flashes a timer. */
		live?: boolean
		/** A 24/7 stream: nothing to seek, so no seek bar. */
		station?: boolean
		/** Light the page around the player with color sampled from the video. */
		ambient?: boolean
		/** Keep the viewer's positions in this browser and resume from them. */
		localPosition?: boolean
		/** Where to resume the video, unless the viewer had all but finished it. */
		resumePosition?: ResumePosition | null
		/** Where to start, in seconds; a live stream takes a negative offset from the edge. */
		startTime?: number | undefined
		/** Nobody chose this start: a queue or Autoplay advance. */
		autoplayed?: boolean
		/** Seconds the left/right arrow keys skip. */
		seekStep?: number
		quality?: string
		cellularQuality?: string
		minimumQuality?: string
		/** Loads what the engine reports playback diagnostics to. */
		diagnostics?: (() => Promise<DiagnosticsListener>) | undefined
		/** Keep the marked ranges off the seek bar until it is hovered, focused or dragged. */
		segmentsOnHover?: boolean
		/** The frames the seek bar previews. */
		storyboard?: StoryboardSource | null
		/** The video's caption tracks; none without `loadCues`. */
		captions?: readonly TranscriptTrack[]
		/** The cues of one of `captions`. */
		loadCues?: ((track: TranscriptTrack) => Promise<TranscriptCue[]>) | undefined
		class?: string
		/** Classes for the ambient glow, which the page can hide in a layout of its own. */
		ambientClass?: string
		/** Controls the page adds to the control bar, before the settings. */
		controls?: Snippet
		/** What sits inside the player: overlays, and features that read its context. */
		children?: Snippet
	}

	let {
		videoId,
		title,
		poster,
		backend,
		live = false,
		station = false,
		ambient = true,
		localPosition = true,
		resumePosition = null,
		startTime,
		autoplayed = false,
		seekStep = 10,
		quality = 'auto',
		cellularQuality = 'auto',
		minimumQuality = '144p',
		diagnostics,
		segmentsOnHover = false,
		storyboard = null,
		captions = [],
		loadCues,
		class: className,
		ambientClass,
		controls,
		children,
	}: Props = $props()

	// The options are fixed for the player's lifetime.
	// svelte-ignore state_referenced_locally
	const player = setPlayerContext(
		new PlayerState({
			backend,
			seekStep,
			station,
			live,
			ambient,
			quality,
			cellularQuality,
			minimumQuality,
			diagnostics,
			localPosition,
			resumePosition,
			storyboard,
			captions,
			loadCues,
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

	const glowWidth = $derived(Math.min(areaWidth, areaHeight * ratio))

	const picture = $derived(pictureBox(areaWidth, areaHeight, ratio))

	$effect(() => (player.inPageFullscreen ? lockPageScroll() : undefined))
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
			!station &&
				'pointer-coarse:[--lift:8px] pointer-coarse:data-[fullscreen=true]:[--rest:max(17px,env(safe-area-inset-bottom))]',
		]}
		{@attach (element) => {
			// Remount only for a new element or video: `mount` reads state (the seek range moves on every
			// tick while live), which must not tear the engine down.
			const [el, id] = [video, videoId]
			return el
				? untrack(() => player.mount(el, element, id, { startTime, autoplayed }))
				: undefined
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
				class={[
					'pointer-events-none absolute inset-x-0 top-0 hidden h-[calc(100%-var(--strip))] items-center justify-center overflow-x-clip dark:flex',
					ambientClass,
				]}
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

		{@render children?.()}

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

		<ControlBar extra={controls}>
			{#if !station}<SeekBar {segmentsOnHover} />{/if}
		</ControlBar>
	</div>
</div>
