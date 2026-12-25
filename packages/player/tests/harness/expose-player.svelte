<!-- Hands over the player it sits in. -->
<script lang="ts">
	import { getPlayerContext, type PlayerState } from '../../src/ui'

	let { expose }: { expose: (player: PlayerState) => void } = $props()

	// The spec takes the player once, at mount.
	// svelte-ignore state_referenced_locally
	expose(getPlayerContext())
</script>
