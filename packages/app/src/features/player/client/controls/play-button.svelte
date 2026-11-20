<script lang="ts">
	import { Pause, Play } from '@lucide/svelte'

	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()
</script>

<button
	type="button"
	aria-label={player.paused ? 'Play' : 'Pause'}
	disabled={!player.playable}
	onclick={() => player.togglePlay()}
	class="relative inline-flex size-9 items-center justify-center rounded-full outline-none hover:bg-on-media/15 focus-visible:ring-2 focus-visible:ring-on-media disabled:opacity-50 pointer-coarse:before:absolute pointer-coarse:before:-inset-1"
>
	{#if player.paused}
		<Play class="size-5 fill-current" />
	{:else}
		<Pause class="size-5 fill-current" />
	{/if}
</button>
