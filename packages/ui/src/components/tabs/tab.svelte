<script lang="ts" module>
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements'

	/*
	 * One tab of a `Tabs` list. With an `href` it is a link to the tab's page (the selected one is the
	 * current page); without, a button the caller selects with `onclick`. Either way it is a `tab`,
	 * and it takes its look from the list's `variant`. Link tabs render in the normal tab order, so a
	 * keyboard reaches every page without JavaScript; once `Tabs` mounts, only one is a tab stop.
	 */
	type Props = Omit<HTMLAnchorAttributes & HTMLButtonAttributes, 'style' | 'href' | 'role'> & {
		href?: string | null
		selected?: boolean | null
		disabled?: boolean | null
	}
</script>

<script lang="ts">
	let { href, selected, disabled, class: className, children, ...rest }: Props = $props()

	const link = $derived(href !== null && href !== undefined)
</script>

<svelte:element
	this={link ? 'a' : 'button'}
	role="tab"
	href={link && !disabled ? href : undefined}
	type={link ? undefined : 'button'}
	disabled={link ? undefined : disabled}
	aria-disabled={link && disabled ? 'true' : undefined}
	aria-selected={Boolean(selected)}
	aria-current={link && selected ? 'page' : undefined}
	tabindex={link && !disabled ? undefined : selected && !disabled ? 0 : -1}
	data-slot="tab"
	class={['tab', className]}
	{...rest}
>
	{@render children?.()}
</svelte:element>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.tab {
			white-space: nowrap;
			text-decoration: none;
			color: var(--muted-foreground);
			outline: none;
			cursor: pointer;
			transition-property: background-color, box-shadow, color;
			transition-duration: var(--duration-hover);

			@media (hover: hover) {
				&:hover {
					color: var(--foreground);
				}
			}

			&:focus-visible {
				box-shadow: 0 0 0 3px var(--ring);
			}

			&:disabled,
			&[aria-disabled='true'] {
				pointer-events: none;
				opacity: 0.45;
			}

			&[aria-selected='true'] {
				color: var(--foreground);
			}
		}

		:global([data-slot='tabs'][data-variant='segmented']) .tab {
			position: relative;
			display: inline-flex;
			flex: 1;
			align-items: center;
			justify-content: center;
			gap: calc(var(--spacing) * 1.5);
			height: calc(100% - 1px);
			padding-inline: calc(var(--spacing) * 3);
			border: 1px solid transparent;
			border-radius: var(--radius-3xl);
			font-size: var(--text-label);
			line-height: var(--text-label--line-height);
			font-weight: var(--text-label--font-weight);

			&[aria-selected='true'] {
				background: var(--surface);
			}
		}

		:global([data-slot='tabs'][data-variant='underline']) .tab {
			display: inline-flex;
			flex-shrink: 0;
			align-items: center;
			height: calc(var(--spacing) * 12);
			padding-inline: calc(var(--spacing) * 0.5);
			border: 0;
			background: transparent;
			font-size: var(--text-tab);
			line-height: var(--text-tab--line-height);
			font-weight: var(--text-tab--font-weight);

			&:focus-visible {
				border-radius: var(--radius-md);
			}

			&[aria-selected='true'] {
				font-weight: 600;
				box-shadow: inset 0 -2px 0 var(--foreground);

				&:focus-visible {
					box-shadow:
						inset 0 -2px 0 var(--foreground),
						0 0 0 3px var(--ring);
				}
			}
		}
	}
</style>
