<script lang="ts">
	import { PictureInPicture2 } from '@lucide/svelte'

	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()
</script>

{#if player.pipAvailable}
	<button
		type="button"
		aria-label={player.pip ? 'Exit picture-in-picture' : 'Picture-in-picture'}
		aria-pressed={player.pip}
		onclick={() => player.togglePip()}
		class="relative inline-flex size-9 items-center justify-center rounded-full outline-none hover:bg-on-media/15 focus-visible:ring-2 focus-visible:ring-on-media aria-pressed:bg-on-media/20 pointer-coarse:before:absolute pointer-coarse:before:-inset-1"
	>
		<PictureInPicture2 class="size-5" />
	</button>
{/if}
