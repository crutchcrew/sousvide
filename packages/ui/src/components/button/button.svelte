<script lang="ts" module>
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements'

	import type { ButtonOwnProps } from './button.types'

	/*
	 * With an `href` the button is a link, which also takes the link attributes below. Styling goes
	 * through data attributes, so no inline style.
	 */
	type ButtonProps = ButtonOwnProps &
		Omit<HTMLButtonAttributes, 'style'> &
		Pick<HTMLAnchorAttributes, 'target' | 'rel' | 'download' | 'hreflang' | 'referrerpolicy'> & {
			href?: string | null
		}
</script>

<script lang="ts">
	import { linkOrButton } from '../../lib/link'

	let {
		variant = 'primary',
		size = 'md',
		icon = false,
		href,
		disabled,
		type,
		class: className,
		children,
		...rest
	}: ButtonProps = $props()
</script>

<svelte:element
	this={href == null ? 'button' : 'a'}
	{...linkOrButton(href, disabled, type)}
	data-slot="button"
	data-variant={variant}
	data-size={size}
	data-icon={icon || undefined}
	class={['button', className]}
	{...rest}
>
	{@render children?.()}
</svelte:element>

<style>
	@layer theme, base, components, utilities;

	/*
	 * The fill, edge and focus ring live on ::before, so pressing scales the surface without moving
	 * the label. Each variant only swaps the custom properties the base rules read, so a caller
	 * recolors a button with them (`[--fill:var(--success)]`), not with `bg-*`.
	 */
	@layer components {
		.button {
			--fill: var(--accent);
			--fill-hover: var(--accent-hover);
			--fill-active: var(--accent-hover);
			--edge: transparent;
			--focus: var(--ring-strong);
			position: relative;
			isolation: isolate;
			display: inline-flex;
			flex-shrink: 0;
			align-items: center;
			justify-content: center;
			gap: calc(var(--spacing) * 1.5);
			height: calc(var(--spacing) * 9);
			padding-inline: calc(var(--spacing) * 4);
			border-radius: calc(infinity * 1px);
			font-size: var(--text-body-lg);
			line-height: var(--text-body-lg--line-height);
			font-weight: 500;
			white-space: nowrap;
			text-decoration: none;
			color: var(--accent-foreground);
			outline: none;
			cursor: pointer;
			user-select: none;

			&::before {
				content: '';
				position: absolute;
				inset: 0;
				z-index: -1;
				border: 1px solid var(--edge);
				border-radius: inherit;
				background: var(--fill);
				transition:
					background-color var(--duration-hover),
					scale var(--duration-hover);
			}

			@media (hover: hover) {
				&:hover::before {
					background: var(--fill-hover);
				}
			}

			&:active::before {
				background: var(--fill-active);
				scale: 0.98;
			}

			&:focus-visible::before {
				box-shadow: 0 0 0 3px var(--focus);
			}

			&:disabled,
			&[aria-disabled='true'] {
				pointer-events: none;
				opacity: 0.45;
			}

			& :global(svg) {
				pointer-events: none;
				flex-shrink: 0;
			}
		}

		.button[data-variant='secondary'] {
			--fill: var(--surface-sunken);
			--fill-hover: var(--hover);
			--fill-active: var(--pressed);
			--focus: var(--ring);
			color: var(--foreground);
		}

		.button[data-variant='outline'] {
			--fill: transparent;
			--fill-hover: var(--hover);
			--fill-active: var(--pressed);
			--edge: var(--input);
			--focus: var(--ring);
			color: var(--foreground);
		}

		.button[data-variant='ghost'] {
			--fill: transparent;
			--fill-hover: var(--hover);
			--fill-active: var(--pressed);
			--focus: var(--ring);
			color: var(--foreground);
		}

		.button[data-variant='destructive'] {
			--fill: var(--destructive);
			--fill-hover: color-mix(in oklab, var(--destructive) 88%, var(--foreground));
			--fill-active: color-mix(in oklab, var(--destructive) 80%, var(--foreground));
			color: var(--destructive-foreground);
		}

		.button[data-size='sm'] {
			height: calc(var(--spacing) * 7);
			padding-inline: calc(var(--spacing) * 3);
			font-size: var(--text-body);
			line-height: var(--text-body--line-height);
		}

		.button[data-size='lg'] {
			height: calc(var(--spacing) * 10);
			padding-inline: calc(var(--spacing) * 5);
		}

		.button[data-icon] {
			width: calc(var(--spacing) * 9);
			padding-inline: 0;

			&[data-size='sm'] {
				width: calc(var(--spacing) * 7);
			}

			&[data-size='lg'] {
				width: calc(var(--spacing) * 10);
			}
		}
	}
</style>
