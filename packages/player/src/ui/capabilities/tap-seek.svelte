<!--
  `Player.TapSeek`: while rendered, the picture takes clicks and taps: play or pause (on touch, show or
  hide the controls), a double tap on a side seeks, a double-click in the middle toggles fullscreen
  (see `tapSeek`). Renders nothing.
-->
<script lang="ts">
	import { getPlayerContext } from '../player.state'
	import { tapSeek } from '../tap-seek'

	const player = getPlayerContext()

	$effect(() => player.takeTaps())

	$effect(() => (player.surface ? tapSeek(player)(player.surface) : undefined))
</script>
