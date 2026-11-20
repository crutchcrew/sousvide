<script lang="ts">
	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()
</script>

<!-- The caption lines over the bottom of the picture, white on a dark box each, as the native client draws them (sousvide-swift, `CaptionsOverlay`). They rise above the control row while it shows. Hidden from assistive technology: the audio says the same. -->
<!-- Sized as a container so the text grows with the picture: 15px on a phone-sized player, then 4% of the picture's height. That is 4cqh, or 2.25cqw (4% of a 16:9 picture's height) where the player is taller than the picture, as in fullscreen on an upright phone. -->
<div
	aria-hidden="true"
	class="[container-type:size] pointer-events-none absolute inset-x-0 top-0 bottom-(--strip)"
>
	<!-- 42px is the control row above the seek strip (its 36px buttons and the 6px under them); --lift and --rest raise it on touch and in fullscreen. -->
	<div
		data-controls={!player.controlsHidden}
		class="absolute inset-x-0 bottom-[calc(var(--rest,0px)+var(--spacing-stack))] flex flex-col items-center gap-0.5 px-gutter text-[max(0.9375rem,min(4cqh,2.25cqw))] leading-snug font-medium text-on-media transition-[bottom] duration-fast ease-in-out data-[controls=true]:bottom-[calc(var(--lift,0px)+var(--rest,0px)+42px+var(--spacing-stack-sm))] motion-reduce:transition-none"
	>
		{#each player.captionLines as line, index (index)}
			<span class="max-w-full rounded-sm bg-scrim/75 px-1.5 py-0.5 text-center">
				{line}
			</span>
		{/each}
	</div>
</div>
