<!--
  `Player`: the root of a player. It holds the context every `Player.*` part reads, plays `videoId`
  on the `<video>` that `Player.Video` renders, and is whatever its children declare.
-->
<script lang="ts">
	import { untrack, type Snippet } from 'svelte'

	import type { PlayerBackend } from '../backend'
	import type { DiagnosticsListener } from '../engine/diagnostics'
	import type { ResumePosition } from '../engine/engine'
	import type { TranscriptCue, TranscriptTrack } from '../transcript'
	import { isCaptionTarget } from './caption-drag'
	import { PlayerState, setPlayerContext } from './player.state'

	interface Props {
		videoId: string
		title: string
		poster: string
		/** Everything the engine asks the server. */
		backend: PlayerBackend
		/** Expected before the engine knows, so a live stream never flashes a timer. */
		live?: boolean
		/** A 24/7 stream: nothing to seek, so no progress bar. */
		station?: boolean
		/** Keep the viewer's positions in this browser and resume from them. Turning it off stops a loaded video too. */
		localPosition?: boolean
		/** Where to resume the video, unless the viewer had all but finished it. */
		resumePosition?: ResumePosition | null
		/** Where to start, in seconds; a live stream takes a negative offset from the edge. */
		startTime?: number | undefined
		/** Nobody chose this start: a queue or Autoplay advance. */
		autoplayed?: boolean
		/** Seconds the arrow keys, media keys and side taps skip. */
		seekStep?: number
		quality?: string
		cellularQuality?: string
		minimumQuality?: string
		/** Loads what the engine reports playback diagnostics to. */
		diagnostics?: (() => Promise<DiagnosticsListener>) | undefined
		/** The video's caption tracks; none without `loadCues`. */
		captions?: readonly TranscriptTrack[]
		/** The cues of one of `captions`. */
		loadCues?: ((track: TranscriptTrack) => Promise<TranscriptCue[]>) | undefined
		class?: string
		/** The player's parts, and features that read its context. */
		children?: Snippet
	}

	let {
		videoId,
		title,
		poster,
		backend,
		live = false,
		station = false,
		localPosition = true,
		resumePosition = null,
		startTime,
		autoplayed = false,
		seekStep = 10,
		quality = 'auto',
		cellularQuality = 'auto',
		minimumQuality = '144p',
		diagnostics,
		captions = [],
		loadCues,
		class: className,
		children,
	}: Props = $props()

	// The options are fixed for the player's lifetime.
	// svelte-ignore state_referenced_locally
	const player = setPlayerContext(
		new PlayerState({
			backend,
			poster: () => poster,
			seekStep,
			station,
			live,
			quality,
			cellularQuality,
			minimumQuality,
			diagnostics,
			localPosition: () => localPosition,
			resumePosition,
			captions,
			loadCues,
		}),
	)
</script>

<div class={['relative h-full w-full', className]}>
	<div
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
			// With `Player.TapSeek` in, a touch on the picture while the controls are hidden is a tap or the
			// first half of a double tap: the tap gesture decides, so a seek doesn't reveal them. Everything
			// else wakes them.
			if (
				player.tapsTaken &&
				event.pointerType !== 'mouse' &&
				event.target === player.surface &&
				player.controlsHidden
			) {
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
			const [el, id] = [player.videoElement, videoId]
			return el
				? untrack(() => player.mount(el, element, id, { startTime, autoplayed }))
				: undefined
		}}
	>
		{@render children?.()}
	</div>
</div>
