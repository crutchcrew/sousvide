<script lang="ts">
	import { Pause } from '@lucide/svelte'

	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()
</script>

<!-- A pause icon in the middle of the player: settles in on pause, grows and fades away on play. -->
{#if player.playPause}
	<!-- Sized as a container so the icon can be 20% of the player's height (`cqh`). -->
	<div
		aria-hidden="true"
		class="[container-type:size] pointer-events-none absolute inset-x-0 top-0 bottom-(--strip) z-10 flex items-center justify-center pointer-coarse:hidden"
	>
		<Pause
			data-state={player.playPause}
			strokeWidth={0}
			class="size-[20cqh] fill-on-media drop-shadow-media motion-safe:data-[state=paused]:animate-fade-scale-in motion-safe:data-[state=playing]:animate-fade-scale-out motion-reduce:data-[state=playing]:hidden"
		/>
	</div>
{/if}
