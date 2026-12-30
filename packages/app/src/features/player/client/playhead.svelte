<!-- Tells the rest of the page, such as the chat replay, where the video is. Renders nothing; sits inside the player. -->
<script lang="ts">
	import { getPlayerContext } from '@sousvide/player'

	import { reportPlayhead } from '#/lib/playhead'

	const player = getPlayerContext()

	$effect(() => {
		const { videoId, currentTime, paused, playbackRate: rate } = player

		// Read for its changes only: it is 0 before the video starts from its position, and again while the stream reloads.
		// oxlint-disable-next-line eslint/no-unused-expressions -- See above.
		currentTime

		const seconds = player.position()

		if (videoId !== null && seconds !== null) {
			reportPlayhead({ videoId, seconds, paused, rate })
		}
	})

	$effect(() => () => reportPlayhead(null))
</script>
