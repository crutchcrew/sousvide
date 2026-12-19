<!-- `Player.SwipeDown`: while rendered, a swipe down on the picture leaves fullscreen. Renders nothing. -->
<script lang="ts">
	import { getPlayerContext } from '../player.state'
	import { swipeDown } from '../swipe-down'

	const player = getPlayerContext()

	$effect(() => (player.surface ? swipeDown(player)(player.surface) : undefined))
</script>
