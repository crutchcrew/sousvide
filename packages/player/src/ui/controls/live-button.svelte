<script lang="ts">
	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()
</script>

{#if player.live && player.station}
	<button
		type="button"
		disabled
		aria-label="Station"
		class="inline-flex h-9 items-center gap-1.5 rounded-full px-2 text-body disabled:cursor-default"
	>
		<span class="size-2 rounded-full bg-media-red" aria-hidden="true"></span>
		Station
	</button>
{:else if player.live}
	<button
		type="button"
		data-edge={player.atLiveEdge}
		aria-label={player.atLiveEdge ? 'Live' : 'Go to live'}
		onclick={() => player.goLive()}
		class="group/live relative inline-flex h-9 items-center gap-1.5 rounded-full px-2 text-body outline-none hover:bg-on-media/15 focus-visible:ring-2 focus-visible:ring-on-media pointer-coarse:before:absolute pointer-coarse:before:-inset-1"
	>
		<span
			class="size-2 rounded-full bg-on-media/50 group-data-[edge=true]/live:bg-media-red"
			aria-hidden="true"
		></span>
		Live
	</button>
{/if}
