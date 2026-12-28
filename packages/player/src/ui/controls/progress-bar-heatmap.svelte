<!--
  `Player.ProgressBarHeatmap`: the "Most replayed" graph right above the track, while
  `Player.ProgressBar` is hovered, focused or dragged. Touch has no hover, so there it shows with the
  controls. Sits inside the progress bar.
-->
<script lang="ts">
	import { HEATMAP_HEIGHT, heatmapPath } from '../heatmap-path'
	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()

	// A live bar is a moving window, which the video's times have no place on.
	const path = $derived(
		player.heatmap && !player.live ? heatmapPath(player.heatmap, player.seekRange.end) : '',
	)
</script>

{#if path !== ''}
	<svg
		data-player-heatmap
		aria-hidden="true"
		viewBox="0 0 100 {HEATMAP_HEIGHT}"
		preserveAspectRatio="none"
		class="pointer-events-none absolute inset-x-0 bottom-full h-10 w-full origin-bottom scale-y-0 fill-on-media/25 transition-[scale] duration-hover ease-interaction group-has-focus-visible/seek:scale-y-100 group-data-dragging/seek:scale-y-100 group-data-hover/seek:scale-y-100 motion-reduce:transition-none pointer-coarse:scale-y-100"
	>
		<path d={path} />
	</svg>
{/if}
