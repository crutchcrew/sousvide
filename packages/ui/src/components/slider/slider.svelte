<script lang="ts">
	import type { Snippet } from 'svelte'
	import type { ClassValue } from 'svelte/elements'

	import { nearestStop } from './slider.utils'

	interface Props {
		value: number
		min?: number
		max: number
		step?: number
		label: string | null
		/** What the value reads as, shown in the header and announced; a trailing "(note)" is muted. */
		valueText?: string | null
		/** One label for each step from `min`; the slider is stepped and draws a dot for each. */
		stops?: string[] | null
		icon?: Snippet | null
		/** While a mouse or pen hovers a stepped slider, tip the label of the stop nearest the pointer. */
		stopTips?: boolean
		disabled?: boolean
		onValueChange: (value: number) => void
		class?: ClassValue
	}

	let {
		value,
		min = 0,
		max,
		step = 1,
		label,
		valueText,
		stops,
		icon,
		stopTips = false,
		disabled = false,
		onValueChange,
		class: className,
	}: Props = $props()

	const id = $props.id()

	const stepped = $derived(Boolean(stops?.length))

	const now = $derived(Math.min(Math.max(value, min), Math.max(min, max)))

	const fraction = $derived(max > min ? (now - min) / (max - min) : 0)

	const currentStop = $derived(stops?.[Math.round((now - min) / step)])

	const displayValue = $derived(valueText ?? (stepped ? (currentStop ?? '') : `${now}%`))

	const valueParts = $derived(/^(?<main>.*?)\s*(?<note>\(.*\))$/u.exec(displayValue))

	const stopTipsOn = $derived(stopTips && stepped && !disabled)

	/* Kept after the pointer leaves so the tip fades out with its label rather than blanking. */
	let hoveredStop = $state(0)

	let hovering = $state(false)

	const stopEdge = $derived.by(() => {
		if (hoveredStop === 0) {
			return 'start'
		}

		return hoveredStop === (stops?.length ?? 1) - 1 ? 'end' : 'middle'
	})

	function trackStop(event: PointerEvent & { currentTarget: HTMLInputElement }) {
		// A finger covers the control and has no hover, so touch keeps the plain slider.
		if (!stopTipsOn || !stops || event.pointerType === 'touch') {
			return
		}

		const { left, width } = event.currentTarget.getBoundingClientRect()
		hoveredStop = nearestStop({
			x: event.clientX - left,
			width,
			min,
			max,
			step,
			count: stops.length,
		})
		hovering = true
	}
</script>

<div
	data-slot="slider"
	data-stepped={stepped || undefined}
	data-disabled={disabled || undefined}
	class={['slider', className]}
>
	{#if label || displayValue}
		<div class="header" data-icon={icon ? '' : undefined}>
			<label for={id}>
				{#if icon}
					<span aria-hidden="true" class="icon">
						{@render icon()}
					</span>
				{/if}
				{label}
			</label>
			<span class="value" data-muted={(stepped && !valueParts) || undefined}>
				{valueParts ? valueParts.groups?.main : displayValue}{#if valueParts}{' '}<span
						class="note"
					>
						{valueParts.groups?.note}
					</span>
				{/if}
			</span>
		</div>
	{/if}
	<div class="control" style:--value={fraction}>
		<!-- The native 8 px thumb makes its travel match the 4 px endpoint inset. -->
		<input
			{id}
			type="range"
			{min}
			{max}
			{step}
			value={now}
			{disabled}
			aria-valuetext={valueText ?? (stepped ? currentStop : undefined) ?? displayValue}
			oninput={(event) => onValueChange(event.currentTarget.valueAsNumber)}
			onpointerenter={trackStop}
			onpointermove={trackStop}
			onpointerleave={() => (hovering = false)}
		/>
		<div aria-hidden="true" class="track"></div>
		{#if stepped && stops}
			{#each stops as stop, i (i)}
				<span aria-hidden="true" class="dot" style:--stop={max > min ? (i * step) / (max - min) : 0}
				></span>
			{/each}
		{:else}
			<div aria-hidden="true" class="fill"></div>
		{/if}
		<div aria-hidden="true" class="thumb"></div>
		{#if stopTipsOn && stops}
			<span
				aria-hidden="true"
				data-slot="slider-stop-tip"
				data-visible={hovering || undefined}
				data-edge={stopEdge}
				style:--stop={max > min ? (hoveredStop * step) / (max - min) : 0}
				class="tip"
			>
				{stops[hoveredStop]}
			</span>
		{/if}
	</div>
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.slider {
			display: flex;
			flex-direction: column;
			gap: calc(var(--spacing) * 2);
			color: var(--foreground);

			&[data-disabled] {
				opacity: 0.45;
			}
		}

		.header {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: calc(var(--spacing) * 4);
			font-size: var(--text-control);
			line-height: normal;
			font-weight: 500;

			&[data-icon] {
				font-size: var(--text-body);
				font-weight: 400;
			}

			& label {
				display: flex;
				align-items: center;
				gap: calc(var(--spacing) * 2.5);
			}
		}

		.icon {
			display: flex;
			color: var(--muted-foreground);

			& :global(svg) {
				width: 18px;
				height: 18px;
			}
		}

		.value {
			font-variant-numeric: tabular-nums;

			&[data-muted] {
				color: var(--muted-foreground);
			}
		}

		.note {
			color: var(--muted-foreground);
		}

		.control {
			position: relative;
			height: calc(var(--spacing) * 5);
		}

		/* The invisible native range takes input over a 44 px tall hit area; the parts below draw it. */
		input {
			position: absolute;
			top: calc(var(--spacing) * -3);
			left: 0;
			z-index: 10;
			width: 100%;
			height: calc(var(--spacing) * 11);
			margin: 0;
			appearance: none;
			background: transparent;
			opacity: 0;
			outline: none;
			cursor: pointer;

			&:disabled {
				cursor: not-allowed;
			}

			&::-webkit-slider-thumb {
				width: 8px;
				height: 8px;
				appearance: none;
				border: 0;
				border-radius: calc(infinity * 1px);
			}

			&::-moz-range-thumb {
				width: 8px;
				height: 8px;
				border: 0;
				border-radius: calc(infinity * 1px);
			}

			&::-webkit-slider-runnable-track {
				height: 8px;
			}

			&::-moz-range-track {
				height: 8px;
			}
		}

		.track,
		.fill,
		.dot,
		.thumb,
		.tip {
			position: absolute;
			pointer-events: none;
		}

		.track {
			inset-inline: 0;
			top: calc(var(--spacing) * 1.5);
			height: calc(var(--spacing) * 2);
			border-radius: calc(infinity * 1px);
			background: var(--track);
		}

		.fill {
			top: calc(var(--spacing) * 1.5);
			left: 0;
			width: calc(4px + (100% - 8px) * var(--value));
			height: calc(var(--spacing) * 2);
			border-radius: calc(infinity * 1px);
			background: var(--accent);
		}

		.dot {
			top: calc(var(--spacing) * 2);
			left: calc(2px + (100% - 8px) * var(--stop));
			width: calc(var(--spacing) * 1);
			height: calc(var(--spacing) * 1);
			border-radius: calc(infinity * 1px);
			background: color-mix(in oklab, var(--muted-foreground) 50%, transparent);
		}

		.thumb {
			top: calc(var(--spacing) * 0.5);
			left: calc((100% - 8px) * var(--value) - 4px);
			width: calc(var(--spacing) * 4);
			height: calc(var(--spacing) * 4);
			border-radius: calc(infinity * 1px);
			background: var(--accent);
			box-shadow: 0 0 0 2px var(--surface);
			transition: box-shadow var(--duration-hover);
		}

		input:focus-visible ~ .thumb {
			box-shadow:
				0 0 0 2px var(--surface),
				0 0 0 5px var(--ring-strong);
		}

		/* Sits over the input's hit area, so it lets the pointer through to keep the hover alive. */
		.tip {
			bottom: calc(100% + 6px);
			left: calc(4px + (100% - 8px) * var(--stop));
			padding: 3px calc(var(--spacing) * 2);
			border-radius: var(--radius-md);
			background: var(--foreground);
			font-size: var(--text-caption);
			line-height: 1.2;
			font-weight: 500;
			white-space: nowrap;
			color: var(--accent-foreground);
			translate: -50% 0;
			opacity: 0;
			transition: opacity var(--duration-hover);

			&[data-visible] {
				opacity: 1;
			}

			/* The first and last tips line up with their dot so the menu's edges don't clip them. */
			&[data-edge='start'] {
				translate: -2px 0;
			}

			&[data-edge='end'] {
				translate: calc(-100% + 2px) 0;
			}
		}
	}
</style>
