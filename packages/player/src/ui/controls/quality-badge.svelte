<!--
  `Player.QualityBadge`: "HD", "2K" or "4K" for the height playing now (or `height`), nothing below HD.
  It pins to the top-right corner of a positioned parent (the settings gear).
-->
<script lang="ts">
	import { qualityBadge } from '../../engine/quality'
	import { getPlayerContext } from '../player.state'

	let { height }: { height?: number | string | null } = $props()

	const player = getPlayerContext()

	// Like Shaka UI's current-quality mark: the height actually playing, Auto included.
	const playing = $derived(player.qualityLevels.find((level) => level.active)?.height ?? null)

	const label = $derived(qualityBadge(height === undefined ? playing : height))
</script>

{#if label}
	<span
		class="badge badge-pill badge-white badge-sm absolute -top-1.5 left-[23px] font-semibold"
		aria-hidden="true"
	>
		{label}
	</span>
{/if}
