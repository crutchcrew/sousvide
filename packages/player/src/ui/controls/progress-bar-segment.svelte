<!--
  `Player.ProgressBarSegment`: a range on the progress bar, drawn for as long as this is rendered: a chapter, or with `color` a marked
  range (a point when it has no length). Renders nothing itself; it sits anywhere inside the player.
-->
<script lang="ts">
	import { untrack } from 'svelte'

	import { getPlayerContext, type ProgressSegment } from '../player.state'

	let { start, end, label, color }: ProgressSegment = $props()

	const player = getPlayerContext()

	// Only the props rerun it: adding reads the list it changes.
	$effect(() => {
		const segment = { start, end, label, color }

		return untrack(() => player.addSegment(segment))
	})
</script>
