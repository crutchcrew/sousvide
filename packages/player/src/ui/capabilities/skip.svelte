<!--
  `Player.Skip`: a range the player skips while this is rendered. `auto` jumps to `end` when playback
  runs into the range; `prompt` jumps there on a forward seek (the right arrow, a tap on the right)
  while the playhead is inside. Renders nothing.
-->
<script lang="ts">
	import { untrack } from 'svelte'

	import { getPlayerContext } from '../player.state'
	import type { SkipRange } from '../skip-ranges'

	let {
		start,
		end,
		mode = 'prompt',
	}: Omit<SkipRange, 'mode'> & { mode?: SkipRange['mode'] } = $props()

	const player = getPlayerContext()

	// Only the props rerun it: adding reads the list it changes.
	$effect(() => {
		const range = { start, end, mode }

		return untrack(() => player.addSkip(range))
	})
</script>
