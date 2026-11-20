<script lang="ts" module>
	import type { HTMLLabelAttributes } from 'svelte/elements'

	type Props = Omit<HTMLLabelAttributes, 'style'> & {
		/** The radio's value, submitted with the group's `name`. */
		value: string
		disabled?: boolean
	}
</script>

<script lang="ts">
	import { getToggleGroup } from './toggle-group-state'

	let { value, disabled = false, class: className, children, ...rest }: Props = $props()

	const group = getToggleGroup()

	const checked = $derived(group.value === value)

	const off = $derived(disabled || group.disabled)
</script>

<label
	data-slot="toggle-group-item"
	data-selected={checked || undefined}
	data-disabled={off || undefined}
	class={['item', className]}
	{...rest}
>
	<input
		type="radio"
		name={group.name}
		{value}
		{checked}
		disabled={off}
		required={group.required}
		form={group.form}
		aria-label={rest['aria-label']}
		onchange={() => group.select(value)}
	/>
	{@render children?.()}
</label>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.item {
			position: relative;
			box-sizing: border-box;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			gap: calc(var(--spacing) * 1.5);
			height: 30px;
			padding-inline: calc(var(--spacing) * 3.5);
			border: 1px solid transparent;
			border-radius: calc(infinity * 1px);
			font-size: var(--text-control);
			line-height: var(--text-control--line-height);
			font-weight: 500;
			white-space: nowrap;
			color: var(--muted-foreground);
			cursor: pointer;
			transition-property: background-color, box-shadow, color;
			transition-duration: var(--duration-hover);

			@media (hover: hover) {
				&:hover {
					color: var(--foreground);
				}
			}

			&:has(:focus-visible) {
				box-shadow: 0 0 0 3px var(--ring);
			}

			/* The thumb is the item's own fill over a rim drawn by its border. */
			&[data-selected] {
				border-color: var(--toggle-thumb-edge);
				background: var(--toggle-thumb) padding-box;
				font-weight: 600;
				color: var(--foreground);
			}

			&[data-disabled] {
				pointer-events: none;
				opacity: 0.45;
			}

			& :global(svg) {
				flex-shrink: 0;
				width: calc(var(--spacing) * 4);
				height: calc(var(--spacing) * 4);
			}
		}

		/* The radio stays in the accessibility tree and the form, visually hidden. */
		input {
			position: absolute;
			width: 1px;
			height: 1px;
			margin: -1px;
			padding: 0;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
			border: 0;
		}

		:global([data-slot='toggle-group'][data-variant='fill']) .item {
			flex: 1;
		}

		:global([data-slot='toggle-group'][data-variant='compact']) .item {
			height: 26px;
			padding-inline: calc(var(--spacing) * 2.5);
		}

		:global([data-slot='toggle-group'][data-variant='icons']) .item {
			width: calc(var(--spacing) * 8);
			height: 26px;
			padding-inline: 0;
		}
	}
</style>
