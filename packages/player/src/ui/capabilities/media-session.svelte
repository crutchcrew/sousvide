<!-- `Player.MediaSession`: while rendered, hardware and OS media keys seek. Renders nothing. -->
<script lang="ts">
	import { mediaSession } from '../media-session'
	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()

	$effect(() => (player.root ? mediaSession(player)(player.root) : undefined))
</script>
