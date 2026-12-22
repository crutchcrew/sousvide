<!-- Comment timestamps jump the player from elsewhere on the page. Renders nothing; sits inside the player. -->
<script lang="ts">
	import { getPlayerContext } from '@sousvide/player'

	import { listenForSeek } from './seek-request'

	const player = getPlayerContext()

	$effect(() => listenForSeek(player))
</script>
