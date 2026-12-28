<script lang="ts">
	import { Volume1Icon, Volume2Icon, VolumeXIcon } from '@lucide/svelte'
	import { formatPercent } from '@sousvide/ui/format'
	import type { Attachment } from 'svelte/attachments'

	import { getPlayerContext } from '../player.state'

	const WHEEL_STEP = 0.05

	const player = getPlayerContext()

	const level = $derived(player.muted ? 0 : player.volume)

	// oxlint-disable-next-line eslint/no-nested-ternary, unicorn/no-nested-ternary
	const Icon = $derived(level === 0 ? VolumeXIcon : level < 0.5 ? Volume1Icon : Volume2Icon)

	/* Not `onwheel`: Svelte registers that one as passive, and the page must not scroll under it. */
	// oxlint-disable-next-line eslint/func-style
	const wheel: Attachment<HTMLElement> = (element) => {
		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function onWheel(event: WheelEvent) {
			event.preventDefault()
			player.setVolume(level + (event.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP))
		}

		element.addEventListener('wheel', onWheel, { passive: false })

		return () => element.removeEventListener('wheel', onWheel)
	}
</script>

<!-- One pill: the button and the range share a hover background, so the range grows out of the button. -->
<div
	{@attach wheel}
	data-revealed={player.volumeRevealed || undefined}
	class="group/volume flex items-center rounded-full text-on-media transition-[background-color] duration-normal ease-[ease] focus-within:bg-on-media/15 hover:bg-on-media/15 data-revealed:bg-on-media/15 motion-reduce:transition-none"
>
	<button
		type="button"
		aria-label={player.muted ? 'Unmute' : 'Mute'}
		onclick={() => player.toggleMute()}
		class="relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-on-media pointer-coarse:before:absolute pointer-coarse:before:-inset-1"
	>
		<Icon class="size-5" strokeWidth={1.75} aria-hidden="true" />
	</button>
	<span
		class="flex h-9 w-0 shrink-0 items-center overflow-hidden opacity-0 transition-[width,opacity,margin] duration-normal ease-[ease] group-focus-within/volume:mr-3 group-focus-within/volume:ml-0.5 group-focus-within/volume:w-20 group-focus-within/volume:overflow-visible group-focus-within/volume:opacity-100 group-hover/volume:mr-3 group-hover/volume:ml-0.5 group-hover/volume:w-20 group-hover/volume:overflow-visible group-hover/volume:opacity-100 group-data-revealed/volume:mr-3 group-data-revealed/volume:ml-0.5 group-data-revealed/volume:w-20 group-data-revealed/volume:overflow-visible group-data-revealed/volume:opacity-100 motion-reduce:transition-none pointer-coarse:hidden"
	>
		<span
			style:--volume="{level * 100}%"
			class="relative block h-1 w-20 shrink-0 rounded-full bg-on-media/30"
		>
			<span
				class="pointer-events-none absolute inset-y-0 left-0 w-(--volume) rounded-full bg-on-media"
			></span>
			<!-- Extend by half a knob at each end so native range travel matches the 80px track. -->
			<input
				type="range"
				aria-label="Volume"
				aria-valuetext={formatPercent(level, player.locale)}
				min="0"
				max="1"
				step="0.05"
				value={level}
				oninput={(event) => player.setVolume(event.currentTarget.valueAsNumber)}
				class="peer/range absolute top-1/2 -left-1.5 m-0 h-9 w-23 -translate-y-1/2 cursor-pointer appearance-none border-0 bg-transparent p-0 opacity-0 outline-none slider-thumb:size-3 slider-thumb:appearance-none slider-thumb:border-0 slider-track:bg-transparent"
			/>
			<span
				class="pointer-events-none absolute top-1/2 left-(--volume) -mt-1.5 -ml-1.5 size-3 rounded-full bg-on-media shadow-media-knob peer-focus-visible/range:shadow-none peer-focus-visible/range:ring-3 peer-focus-visible/range:ring-on-media/45"
			></span>
		</span>
	</span>
</div>
