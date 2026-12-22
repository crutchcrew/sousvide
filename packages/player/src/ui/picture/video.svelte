<!--
  `Player.Video`: the `<video>` the player plays on, the poster until it loads, and the surface over the
  picture that the gesture parts (`Player.TapSeek`, `Player.HoldSpeed`, `Player.SwipeDown`) listen on.
-->
<script lang="ts">
	import { nativeCaptions } from '../../engine/native-captions'
	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()

	let video: HTMLVideoElement | undefined = $state()

	let surface: HTMLElement | undefined = $state()

	let width = $state(0)

	let height = $state(0)

	$effect(() => {
		player.provideVideo(video ?? null, surface ?? null)

		return () => player.provideVideo(null, null)
	})

	$effect(() => {
		player.measurePicture(width, height)
	})
</script>

<img
	src={player.poster}
	alt=""
	aria-hidden="true"
	class="absolute inset-x-0 top-0 h-[calc(100%-var(--strip))] w-full object-contain"
	hidden={player.status !== 'loading'}
/>

<video
	bind:this={video}
	playsinline
	class="absolute inset-x-0 top-0 h-[calc(100%-var(--strip))] w-full"
	bind:clientWidth={width}
	bind:clientHeight={height}
	onloadedmetadata={(event) => {
		const { videoWidth, videoHeight } = event.currentTarget
		if (videoWidth && videoHeight) player.measurePicture(width, height, videoWidth / videoHeight)
	}}
	{@attach nativeCaptions(player)}
></video>

<!-- What a click, a tap or a press does here is up to the gesture parts; keys are `Player.Keyboard`'s. -->
<button
	bind:this={surface}
	type="button"
	tabindex="-1"
	aria-label="Play or pause"
	data-controls-hidden={player.controlsHidden}
	data-fullscreen={player.fullscreen}
	class="absolute inset-x-0 top-0 bottom-(--strip) cursor-default touch-pan-y select-none [-webkit-touch-callout:none] data-[controls-hidden=true]:cursor-none data-[fullscreen=true]:touch-none"
></button>
