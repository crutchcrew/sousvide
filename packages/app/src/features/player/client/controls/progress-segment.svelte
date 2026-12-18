<!--
  A range on the seek bar, drawn for as long as this is rendered: a chapter, or with `color` a marked
  range (a point when it has no length). Renders nothing itself; it sits anywhere inside the player.
-->
<script lang="ts">
	import { getPlayerContext, type ProgressSegment } from '../player.state'

	let { start, end, label, color }: ProgressSegment = $props()

	const player = getPlayerContext()

	$effect(() => player.addSegment({ start, end, label, color }))
</script>
