<!-- Tells the rest of the page, such as the chat replay, where the video is. Renders nothing; sits inside the player. -->
<script lang="ts">
	import { getPlayerContext } from '@sousvide/player'

	import { reportPlayhead } from '#/lib/playhead'

	const player = getPlayerContext()

	$effect(() => {
		const { videoId, currentTime, paused } = player

		// Until it plays the video is at 0:00, whatever position it is about to start from.
		if (videoId !== null && player.position() !== null) {
			reportPlayhead({ videoId, seconds: currentTime, paused })
		}
	})

	$effect(() => () => reportPlayhead(null))
</script>
