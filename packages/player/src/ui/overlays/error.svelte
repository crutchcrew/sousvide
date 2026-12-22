<!-- `Player.Error`: what went wrong, across the top of the player. -->
<script lang="ts">
	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()
</script>

{#if player.error}
	<div
		role="alert"
		class="absolute inset-x-0 top-0 z-10 bg-destructive px-3 py-2 text-body text-destructive-foreground"
	>
		{player.error}
	</div>
{/if}
