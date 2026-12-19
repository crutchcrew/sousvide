<!--
  `Player.Keyboard`: while rendered, the arrow keys seek and change the volume and space plays or
  pauses, anywhere on the page (see `keyboard`). Renders nothing.
-->
<script lang="ts">
	import { keyboard } from '../keyboard'
	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()

	$effect(() => (player.root ? keyboard(player)(player.root) : undefined))
</script>
