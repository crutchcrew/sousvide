<!--
  `Player.ScrollLock`: while rendered, the page behind the in-page fullscreen doesn't scroll.
  Renders nothing.
-->
<script lang="ts">
	import { getPlayerContext } from '../player.state'
	import { lockPageScroll } from '../scroll-lock'

	const player = getPlayerContext()

	$effect(() => (player.inPageFullscreen ? lockPageScroll() : undefined))
</script>
