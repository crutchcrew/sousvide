<!--
  `Player`: the root of a player. It holds the context every `Player.*` part reads, plays `spec`
  on the `<video>` that `Player.Video` renders, and is whatever its children declare.
-->
<script lang="ts">
	import { untrack, type Snippet } from 'svelte'

	import type { PlayerBackend } from '../backend'
	import type { DiagnosticsListener } from '../engine/diagnostics'
	import type { TranscriptCue, TranscriptTrack } from '../transcript'
	import { isCaptionTarget } from './caption-drag'
	import { PlayerState, setPlayerContext, type PlayerSpec } from './player.state'

	interface Props {
		/** The video to play; one with another `videoId` takes its place on the same `<video>`. */
		spec: PlayerSpec
		/** Everything the engine asks the server. */
		backend: PlayerBackend
		/** Whether to keep the viewer's position in a video in this browser and resume from it. Read at each save. */
		localPosition?: ((videoId: string) => boolean) | undefined
		/** Seconds the arrow keys, media keys and side taps skip. */
		seekStep?: number
		quality?: string
		cellularQuality?: string
		minimumQuality?: string
		/** Loads what the engine reports playback diagnostics to. */
		diagnostics?: (() => Promise<DiagnosticsListener>) | undefined
		/** The cues of one of a video's caption tracks. */
		loadCues?: ((videoId: string, track: TranscriptTrack) => Promise<TranscriptCue[]>) | undefined
		/** The language of the numbers, durations and language names the player shows, as a BCP 47 tag. */
		locale?: string
		class?: string
		/** The player's parts, and features that read its context. */
		children?: Snippet
	}

	let {
		spec,
		backend,
		localPosition,
		seekStep = 10,
		quality = 'auto',
		cellularQuality = 'auto',
		minimumQuality = '144p',
		diagnostics,
		loadCues,
		locale = 'en',
		class: className,
		children,
	}: Props = $props()

	// The options are fixed for the player's lifetime.
	// svelte-ignore state_referenced_locally
	const player = setPlayerContext(
		new PlayerState({
			backend,
			seekStep,
			quality,
			cellularQuality,
			minimumQuality,
			diagnostics,
			localPosition,
			loadCues,
			locale,
		}),
	)

	// Before the parts render, which read the video; it plays once there is a `<video>`.
	// svelte-ignore state_referenced_locally
	player.load(spec)

	const videoId = $derived(spec.videoId)

	// Only another id loads, whether `spec` is replaced or a `$state` one changes in place.
	$effect(() => {
		// oxlint-disable-next-line eslint/no-unused-expressions -- Read to rerun the effect for a new video.
		videoId

		untrack(() => {
			player.load(spec)
		})
	})
</script>

<div class={['relative h-full w-full', className]}>
	<div
		role="region"
		aria-label={player.title}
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
			!player.station &&
				'pointer-coarse:[--lift:8px] pointer-coarse:data-[fullscreen=true]:[--rest:max(17px,env(safe-area-inset-bottom))]',
		]}
		{@attach (element) => {
			// Remount only for a new element: `mount` reads state (the seek range moves on every tick while
			// live), which must not tear the engine down.
			const el = player.videoElement
			return el ? untrack(() => player.mount(el, element)) : undefined
		}}
	>
		{@render children?.()}
	</div>
</div>
