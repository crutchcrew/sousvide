<!--
  Saves a signed-in viewer's position in the video (`PATCH /api/watch/<id>` with `progress`) whenever
  the player offers one, and once more when it goes away. Renders nothing; sits inside the player.
-->
<script lang="ts">
	import { getPlayerContext } from '@sousvide/player'

	import { savePositions } from './saved-position'

	const player = getPlayerContext()

	$effect(() => savePositions(player))
</script>
