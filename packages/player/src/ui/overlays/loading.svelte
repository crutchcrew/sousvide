<!-- `Player.Loading`: a spinner over the picture while the video loads or buffers. -->
<script lang="ts">
	import { LoaderCircle } from '@lucide/svelte'

	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()
</script>

{#if player.busy}
	<div
		class="pointer-events-none absolute inset-x-0 top-0 bottom-(--strip) z-10 flex items-center justify-center"
	>
		<LoaderCircle class="size-10 animate-spin text-on-media" aria-label="Loading" />
	</div>
{/if}
