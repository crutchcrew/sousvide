<!--
  A client-router swap (Astro's ClientRouter) replaces the page under the player: the in-page
  fullscreen ends first, so its scroll lock lets go of this page rather than the next. Renders
  nothing; sits inside the player.
-->
<script lang="ts">
	import { getPlayerContext } from '@sousvide/player'

	const player = getPlayerContext()

	function onBeforeSwap() {
		player.exitInPageFullscreen()
	}

	$effect(() => {
		document.addEventListener('astro:before-swap', onBeforeSwap)

		return () => document.removeEventListener('astro:before-swap', onBeforeSwap)
	})
</script>
