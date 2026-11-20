<script lang="ts" module>
	import type { HTMLAnchorAttributes } from 'svelte/elements'

	/* A filter link; the selected one is the current page. Styling goes through data attributes. */
	type Props = Omit<HTMLAnchorAttributes, 'style'> & {
		href: string
		selected?: boolean
	}
</script>

<script lang="ts">
	let { href, selected = false, class: className, children, ...rest }: Props = $props()
</script>

<a
	{href}
	data-slot="chip"
	data-selected={selected || undefined}
	aria-current={selected ? 'page' : undefined}
	class={['chip', className]}
	{...rest}
>
	{@render children?.()}
</a>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.chip {
			--fill: var(--surface-sunken);
			--fill-hover: var(--hover);
			--focus: var(--ring);
			display: inline-flex;
			flex: none;
			align-items: center;
			gap: calc(var(--spacing) * 1.5);
			height: calc(var(--spacing) * 8);
			padding-inline: calc(var(--spacing) * 3);
			border: 1px solid transparent;
			border-radius: var(--radius-lg);
			background: var(--fill);
			font-size: var(--text-label);
			line-height: 1;
			font-weight: var(--text-label--font-weight);
			white-space: nowrap;
			text-decoration: none;
			color: var(--foreground);
			outline: none;
			transition-property: background-color, box-shadow, color;
			transition-duration: var(--duration-hover);

			@media (hover: hover) {
				&:hover:not(:active) {
					background: var(--fill-hover);
					box-shadow: var(--hover-shadow);
				}
			}

			&:active {
				box-shadow: var(--press-shadow);
			}

			&:focus-visible {
				box-shadow: 0 0 0 3px var(--focus);
			}
		}

		.chip[data-selected] {
			--fill: var(--accent);
			--fill-hover: var(--accent-hover);
			--focus: var(--ring-strong);
			color: var(--accent-foreground);
		}
	}
</style>
