<script lang="ts" module>
	import type { HTMLInputAttributes } from 'svelte/elements'

	/*
	 * Keeps native form, label and change-event behavior. The row is as tall as the 20 px box;
	 * indeterminate uses the checked material with a minus.
	 */
	type Props = Omit<HTMLInputAttributes, 'type' | 'style'>
</script>

<script lang="ts">
	import { CheckIcon, MinusIcon } from '@lucide/svelte'

	let {
		class: className,
		checked = $bindable(false),
		indeterminate = $bindable(false),
		children,
		...rest
	}: Props = $props()
</script>

<label data-slot="checkbox" class={['checkbox', className]}>
	<span class="box">
		<input type="checkbox" bind:checked bind:indeterminate {...rest} />
		{#if indeterminate}
			<MinusIcon strokeWidth={3} aria-hidden="true" />
		{:else if checked}
			<CheckIcon strokeWidth={3} aria-hidden="true" />
		{/if}
	</span>
	{@render children?.()}
</label>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.checkbox {
			display: inline-flex;
			align-items: center;
			gap: calc(var(--spacing) * 2.5);
			font-size: var(--text-label);
			line-height: var(--text-label--line-height);
			font-weight: var(--text-label--font-weight);
			color: var(--foreground);
			cursor: pointer;
			user-select: none;

			&:has(:disabled) {
				pointer-events: none;
			}
		}

		.box {
			position: relative;
			display: inline-flex;
			flex-shrink: 0;
			width: calc(var(--spacing) * 5);
			height: calc(var(--spacing) * 5);

			&:has(:disabled) {
				opacity: 0.45;
			}

			/* The mark sits over the input, so clicks have to pass through it. */
			& :global(svg) {
				position: absolute;
				inset: 0;
				margin: auto;
				width: calc(var(--spacing) * 3.5);
				height: calc(var(--spacing) * 3.5);
				color: var(--accent-foreground);
				pointer-events: none;
			}
		}

		input {
			width: 100%;
			height: 100%;
			margin: 0;
			padding: 0;
			appearance: none;
			border: 2px solid var(--check-edge);
			border-radius: var(--radius-md);
			background: transparent;
			outline: none;
			transition-property: background-color, border-color, box-shadow;
			transition-duration: var(--duration-hover);

			&:checked,
			&:indeterminate {
				border-color: var(--accent);
				background: var(--accent);
			}

			@media (hover: hover) {
				&:enabled:hover {
					border-color: var(--foreground);
				}

				&:enabled:is(:checked, :indeterminate):hover {
					border-color: var(--accent-hover);
					background: var(--accent-hover);
				}
			}

			&:enabled:active {
				box-shadow: var(--press-shadow);
			}

			&:enabled:focus-visible {
				box-shadow: 0 0 0 3px var(--ring-strong);
			}
		}
	}
</style>
