<script lang="ts">
	import { FastForwardIcon, RewindIcon } from '@lucide/svelte'
	import { formatSeconds } from '@sousvide/ui/format'

	import { getPlayerContext } from '../player.state'
	import { shownSkipSeconds } from '../skip-run'

	const player = getPlayerContext()

	const skip = $derived(player.skip)

	const back = $derived(skip?.side === 'back')

	const Icon = $derived(back ? RewindIcon : FastForwardIcon)

	const sign = $derived(back ? '−' : '+')
</script>

<!-- A small icon and signed jump total near the skipped edge (arrow keys, media keys and taps alike); the icon nudges toward the seek direction on each step and the indicator fades out once the skips stop. -->
<!-- Sized as a container so the icon and label scale with the player's height (`cqh`). -->
{#if skip && !player.station}
	<div
		aria-hidden="true"
		class="[container-type:size] pointer-events-none absolute inset-x-0 top-0 bottom-(--strip) z-10 overflow-hidden"
	>
		<div
			data-active={skip.active}
			data-side={skip.side}
			class="absolute inset-y-0 flex flex-col items-center justify-center gap-[1cqh] text-on-media drop-shadow-media transition-opacity duration-slow data-[active=false]:opacity-0 data-[active=true]:transition-none data-[side=back]:left-[6%] data-[side=back]:[--nudge:-30%] data-[side=forward]:right-[6%] data-[side=forward]:[--nudge:30%] motion-reduce:transition-none"
		>
			{#key skip.steps}
				<Icon
					strokeWidth={2.5}
					class="size-[clamp(1.5rem,6cqh,2.75rem)] animate-seek-nudge motion-reduce:animate-none"
				/>
			{/key}
			<span class="text-[clamp(0.75rem,3cqh,1.125rem)] font-semibold tabular-nums">
				{sign}{formatSeconds(shownSkipSeconds(skip), player.locale)}
			</span>
		</div>
	</div>
{/if}
