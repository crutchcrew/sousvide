<script lang="ts">
	import { formatDuration } from '@sousvide/ui/format'

	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()

	// Live streams and stations have no duration to show; an ended stream (post-live) keeps its timer.
</script>

{#if !player.live && !player.station}
	<span class="text-body tabular-nums">
		{formatDuration(player.currentTime)} / {formatDuration(player.seekRange.end)}
	</span>
{/if}
