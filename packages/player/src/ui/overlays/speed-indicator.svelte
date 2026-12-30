<script lang="ts">
	import { FastForwardIcon } from '@lucide/svelte'
	import { formatExact } from '@sousvide/ui/format'

	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()
</script>

<!-- A pill at the top of the picture with the rate a press-and-hold plays at (2x, or what a sliding finger set), or for a moment the rate a key chose; fades out after. -->
<!-- Sized as a container so the pill scales with the player's height (`cqh`). -->
<div
	aria-hidden="true"
	class="[container-type:size] pointer-events-none absolute inset-x-0 top-0 bottom-(--strip) z-10"
>
	<div
		data-active={player.speedRevealed}
		class="absolute top-[6cqh] left-1/2 flex -translate-x-1/2 items-center gap-[1.5cqh] rounded-full bg-media-tooltip px-[3cqh] py-[1.5cqh] text-on-media drop-shadow-media transition-opacity duration-slow data-[active=false]:opacity-0 motion-reduce:transition-none"
	>
		<FastForwardIcon strokeWidth={2.5} class="size-[5cqh]" />
		<span class="text-[4cqh] font-semibold tabular-nums">
			{formatExact(player.revealedRate, player.locale)}x
		</span>
	</div>
</div>
