<!--
  `Player.Ambient`: lights the page around the player with color sampled from the video, in dark mode,
  while the viewer leaves Ambient light on.
-->
<script lang="ts">
	import { ambient as ambientGlow } from '../ambient'
	import { getPlayerContext } from '../player.state'

	/** `class` goes on the glow's box, so a page can hide it in a layout of its own. */
	let { class: className }: { class?: string } = $props()

	const player = getPlayerContext()
</script>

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
			className,
		]}
		style:--ar={player.ratio}
	>
		<div
			aria-hidden="true"
			class="group/glow pointer-events-none relative -z-10 aspect-(--ar) w-(--glow-width)"
			style:--glow-width="{player.pictureWidth}px"
			{@attach ambientGlow(player.videoElement ?? undefined)}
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
				src={player.poster}
				alt=""
				class="absolute inset-0 size-full scale-[1.05] object-cover opacity-[0.1925] blur-[40px] saturate-[1.15] transition-opacity duration-slower ease-out-expo group-data-[glow=sampled]/glow:opacity-0"
			/>
		</div>
	</div>
{/if}
