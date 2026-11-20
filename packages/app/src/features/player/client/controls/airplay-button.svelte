<script lang="ts">
	import { AirplayIcon } from '@lucide/svelte'

	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()
</script>

{#if player.airplayAvailable}
	<button
		type="button"
		aria-label="AirPlay"
		aria-pressed={player.airplay}
		onclick={() => player.showAirplayPicker()}
		class="relative inline-flex size-9 items-center justify-center rounded-full outline-none hover:bg-on-media/15 focus-visible:ring-2 focus-visible:ring-on-media aria-pressed:bg-on-media/20 pointer-coarse:before:absolute pointer-coarse:before:-inset-1"
	>
		<AirplayIcon class="size-5" />
	</button>
{/if}
