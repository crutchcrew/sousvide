<!--
  Records the video in the viewer's history (`PATCH /api/watch/<id>` with `played`) once it first
  plays. Renders nothing; sits inside the player.
-->
<script lang="ts">
	import { getPlayerContext } from '@sousvide/player'

	import { patchWatch } from './watch-parts'

	/** Whether to record this video: not once it played in a private session. */
	let { records }: { records: (videoId: string) => boolean } = $props()

	const player = getPlayerContext()

	$effect(() =>
		player.on('firstplaying', ({ videoId }) => {
			if (records(videoId)) {
				// oxlint-disable-next-line eslint/no-void -- History is best effort.
				void patchWatch(videoId, { played: true })
			}
		}),
	)
</script>
