<script lang="ts">
	import { GaugeIcon, HdIcon, Volume2Icon } from '@lucide/svelte'
	import type { ComponentProps } from 'svelte'

	import Slider from './slider.svelte'

	type Props = Pick<ComponentProps<typeof Slider>, 'stopTips' | 'disabled'> & {
		withStops?: boolean
		withIcon?: boolean
	}

	let { withStops = false, stopTips = false, disabled = false, withIcon = true }: Props = $props()

	let volume = $state(60)

	let speed = $state(3)

	let quality = $state(5)

	const speeds = ['0.25×', '0.5×', '0.75×', 'Normal', '1.25×', '1.5×', '1.75×', '2×']

	const qualities = ['144p', '240p', '360p', '480p', '720p', '1080p']
</script>

<div class="max-w-[320px]">
	{#if withStops && stopTips}
		<Slider
			value={quality}
			max={qualities.length - 1}
			label="Quality"
			valueText={quality === qualities.length - 1 ? 'Auto (1080p)' : qualities[quality]}
			stops={qualities}
			{stopTips}
			{disabled}
			onValueChange={(value) => (quality = value)}
		>
			{#snippet icon()}<HdIcon />{/snippet}
		</Slider>
	{:else if withStops}
		<Slider
			value={speed}
			max={speeds.length - 1}
			label="Speed"
			stops={speeds}
			{disabled}
			onValueChange={(value) => (speed = value)}
		>
			{#snippet icon()}<GaugeIcon />{/snippet}
		</Slider>
	{:else}
		<Slider
			value={volume}
			max={100}
			label="Volume"
			icon={withIcon ? volumeIcon : null}
			{disabled}
			onValueChange={(value) => (volume = value)}
		/>
	{/if}
</div>

{#snippet volumeIcon()}<Volume2Icon />{/snippet}
