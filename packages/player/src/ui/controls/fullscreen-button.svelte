<script lang="ts">
	import { Maximize, Minimize } from '@lucide/svelte'

	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()
</script>

<button
	type="button"
	aria-label={player.fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
	onclick={() => player.toggleFullscreen()}
	class="relative inline-flex size-9 items-center justify-center rounded-full outline-none hover:bg-on-media/15 focus-visible:ring-2 focus-visible:ring-on-media pointer-coarse:before:absolute pointer-coarse:before:-inset-1"
>
	{#if player.fullscreen}
		<Minimize class="size-5" />
	{:else}
		<Maximize class="size-5" />
	{/if}
</button>
