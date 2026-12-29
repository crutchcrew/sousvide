<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements'

	type Props = Omit<HTMLAttributes<HTMLDivElement>, 'style'> & {
		/** Completed share from 0 to 1; `null` for indeterminate. */
		value: number | null
		/** Visible label; an empty or null label hides the label row. */
		label?: string | null
		/** Names the bar when there is no visible label. */
		'aria-label'?: string
		/** BCP 47 tag the percentage is formatted in. */
		locale?: string
	}

	let {
		value,
		label,
		'aria-label': ariaLabel = 'Progress',
		locale = 'en',
		class: className,
		...rest
	}: Props = $props()

	const labelId = $props.id()

	const percentage = $derived.by(() => {
		if (value === null) {
			return null
		}

		const finiteValue = Number.isFinite(value) ? value : 0

		const fraction = Math.min(1, Math.max(0, finiteValue))

		return Math.round(fraction * 100)
	})

	const percentFormat = $derived(new Intl.NumberFormat(locale, { style: 'percent' }))
</script>

<div data-slot="progress" class={['progress', className]} {...rest}>
	{#if label}
		<div class="label">
			<span id={labelId}>{label}</span>
			{#if percentage !== null}
				<span class="value">{percentFormat.format(percentage / 100)}</span>
			{/if}
		</div>
	{/if}

	<div
		role="progressbar"
		aria-labelledby={label ? labelId : undefined}
		aria-label={label ? undefined : ariaLabel}
		aria-valuemin={0}
		aria-valuemax={100}
		aria-valuenow={percentage ?? undefined}
		class="track"
	>
		<div
			data-indeterminate={percentage === null || undefined}
			class="fill"
			style:--width="{percentage ?? 100}%"
		></div>
	</div>
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.progress {
			display: flex;
			flex-direction: column;
			gap: calc(var(--spacing) * 2);
			color: var(--foreground);
		}

		.label {
			display: flex;
			justify-content: space-between;
			font-size: var(--text-label-sm);
			line-height: var(--text-label-sm--line-height);
			font-weight: var(--text-label-sm--font-weight);
		}

		.value {
			font-variant-numeric: tabular-nums;
		}

		.track {
			height: calc(var(--spacing) * 1);
			overflow: hidden;
			border-radius: calc(infinity * 1px);
			background: var(--track);
		}

		.fill {
			width: var(--width);
			height: 100%;
			border-radius: inherit;
			background: var(--accent);

			&[data-indeterminate] {
				animation: progress-pulse 2s var(--ease-in-out) infinite;
			}

			@media (prefers-reduced-motion: reduce) {
				animation: none;
			}
		}
	}

	@keyframes progress-pulse {
		50% {
			opacity: 0.5;
		}
	}
</style>
