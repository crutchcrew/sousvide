<!-- A settings row that picks one of `stops` on a slider, with the pick named beside the label. -->
<script lang="ts">
	import { Slider } from '@sousvide/ui/slider'
	import type { Component } from 'svelte'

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
</script>

<div class="flex flex-col gap-2 px-2.5 py-2 text-body">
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
