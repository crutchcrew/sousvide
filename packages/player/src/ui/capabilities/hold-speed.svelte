<!--
  `Player.HoldSpeed`: while rendered, pressing and holding the picture plays faster (see `holdSpeed`).
  Renders nothing.
-->
<script lang="ts">
	import { holdSpeed } from '../hold-speed'
	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()

	$effect(() => (player.surface ? holdSpeed(player)(player.surface) : undefined))
</script>
