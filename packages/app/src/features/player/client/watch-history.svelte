<!--
  Records the video in the viewer's history (`PATCH /api/watch/<id>` with `played`) once it first
  plays. Renders nothing; sits inside the player.
-->
<script lang="ts">
	import { getPlayerContext } from '@sousvide/player'

	import { patchWatch } from './watch-parts'

	const player = getPlayerContext()

	$effect(() =>
		player.on('firstplaying', ({ videoId }) => {
			// oxlint-disable-next-line eslint/no-void -- History is best effort.
			void patchWatch(videoId, { played: true })
		}),
	)
</script>
