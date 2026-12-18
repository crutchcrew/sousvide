<!--
  Quality badge for HD+ heights ("HD", "2K", "4K"). Renders nothing below HD or for null.
  It pins to the top-right corner of a positioned parent (the settings icon).
-->

<script lang="ts">
	import { qualityBadge } from '@sousvide/player/engine/quality'

	interface Props {
		height: number | string | null
	}

	let { height }: Props = $props()

	const label = $derived(qualityBadge(height))
</script>

{#if label}
	<span
		class="badge badge-pill badge-white badge-sm absolute -top-1.5 left-[23px] font-semibold"
		aria-hidden="true"
	>
		{label}
	</span>
{/if}
