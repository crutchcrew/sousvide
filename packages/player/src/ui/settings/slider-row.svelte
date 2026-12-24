<!-- A settings row that picks one of `stops` on a slider, with the pick named beside the label. A lone stop leaves nothing to slide, so it is only named. -->
<script lang="ts">
	import { Slider } from '@sousvide/ui/slider'
	import type { Component } from 'svelte'

	import { row, rowIcon } from './rows'

	let {
		icon: Icon,
		label,
		hint,
		index,
		stops,
		onchange,
	}: {
		icon: Component
		label: string
		hint: string
		index: number
		stops: string[]
		onchange: (index: number) => void
	} = $props()

	let sliderRow = $state<HTMLElement>()

	// A reload can take the levels away. Park focus on the menu, so removing the slider can't drop it on <body>.
	$effect.pre(() => {
		if (stops.length < 2 && sliderRow?.contains(document.activeElement)) {
			sliderRow.closest<HTMLElement>('[popover]')?.focus()
		}
	})
</script>

{#if stops.length > 1}
	<div bind:this={sliderRow} class="flex flex-col gap-2 px-2.5 py-2 text-body">
		<Slider
			value={index}
			max={stops.length - 1}
			{stops}
			{label}
			valueText={hint}
			stopTips
			onValueChange={onchange}
		>
			{#snippet icon()}<Icon />{/snippet}
		</Slider>
	</div>
{:else}
	<div class={['flex items-center justify-between gap-4 py-2 text-body', row]}>
		<span class="flex items-center gap-2.5"><Icon class={rowIcon} />{label}</span>
		<span class="text-muted-foreground">{hint}</span>
	</div>
{/if}
