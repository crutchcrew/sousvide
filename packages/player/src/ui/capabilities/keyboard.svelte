<!--
  `Player.Keyboard`: while rendered, `shortcuts` work anywhere on the page (see `keyboard`). Shows
  nothing; it tells screen readers what a key changed, from inside the root so fullscreen keeps it.
-->
<script lang="ts">
	import { keyboard, type KeyboardOptions } from '../keyboard'
	import { getPlayerContext } from '../player.state'

	let { shortcuts, characterKeys }: KeyboardOptions = $props()

	const player = getPlayerContext()

	$effect(() =>
		player.root ? keyboard(player, { shortcuts, characterKeys })(player.root) : undefined,
	)
</script>

<div aria-live="polite" data-player-announcement class="sr-only">{player.announcement}</div>
