<script lang="ts" module>
	import type { Snippet } from 'svelte'
	import type { HTMLAttributes } from 'svelte/elements'

	export type MenuItemProps = Omit<HTMLAttributes<HTMLElement>, 'style' | 'role' | 'onselect'> & {
		variant?: 'default' | 'destructive'
		onSelect?: (event: Event) => void
		/** Keep the menu open after selecting. */
		keepOpen?: boolean
		/** Renders the item as a link. */
		href?: string | null
		disabled?: boolean
		role?: 'menuitem' | 'menuitemradio' | 'menuitemcheckbox'
		/** Checked state of a radio or checkbox item; shows the check mark. */
		checked?: boolean | null
		/** The row drills down into a sub view. */
		hasPopup?: boolean
		/** A leading icon. */
		icon?: Snippet
		/** A muted trailing value, before the check or submenu chevron. */
		value?: string | null
	}
</script>

<script lang="ts">
	import { CheckIcon, ChevronRightIcon } from '@lucide/svelte'

	import { getMenu } from './menu-state.svelte'

	let {
		variant = 'default',
		onSelect,
		keepOpen = false,
		href,
		disabled,
		role = 'menuitem',
		checked,
		hasPopup,
		icon,
		value,
		class: className,
		children,
		...rest
	}: MenuItemProps = $props()

	const menu = getMenu()

	function onclick(event: MouseEvent) {
		if (disabled) {
			return event.preventDefault()
		}

		onSelect?.(event)

		if (!keepOpen && !event.defaultPrevented) {
			menu.close()
		}
	}
</script>

<svelte:element
	this={href == null ? 'button' : 'a'}
	type={href == null ? 'button' : undefined}
	href={href ?? undefined}
	{role}
	tabindex="-1"
	aria-disabled={disabled || undefined}
	aria-checked={checked ?? undefined}
	aria-haspopup={hasPopup ? 'menu' : undefined}
	data-slot="menu-item"
	data-variant={variant}
	data-layout={menu.layout}
	class={['menu-item', className]}
	{onclick}
	onpointermove={(event: PointerEvent) => {
		const row = event.currentTarget as HTMLElement
		if (!disabled && document.activeElement !== row) row.focus({ preventScroll: true })
	}}
	onpointerleave={() => menu.panel?.focus({ preventScroll: true })}
	{...rest}
>
	{#if icon}
		<span aria-hidden="true" class="icon">
			{@render icon()}
		</span>
	{/if}
	<span class="label">
		{@render children?.()}
	</span>
	{#if value}
		<span class="value">{value}</span>
	{/if}
	{#if checked}
		<CheckIcon aria-hidden="true" />
	{/if}
	{#if hasPopup}
		<ChevronRightIcon aria-hidden="true" class="chevron" />
	{/if}
</svelte:element>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.menu-item {
			display: flex;
			flex-shrink: 0;
			align-items: center;
			gap: calc(var(--spacing) * 3);
			width: 100%;
			min-width: 0;
			height: calc(var(--spacing) * 9);
			padding: 0 calc(var(--spacing) * 2.5);
			border: 0;
			border-radius: var(--radius-lg);
			background: transparent;
			font-size: var(--text-body);
			line-height: var(--text-body--line-height);
			font-weight: 400;
			text-align: left;
			white-space: nowrap;
			text-decoration: none;
			color: var(--foreground);
			outline: none;
			cursor: pointer;
			user-select: none;
			transition-property: background-color, box-shadow, color;
			transition-duration: var(--duration-hover);

			&:focus-visible {
				background: var(--menu-item-hover, var(--menu-hover));
			}

			@media (hover: hover) {
				&:hover {
					background: var(--menu-item-hover, var(--menu-hover));
				}
			}

			&:focus-visible {
				box-shadow: inset 0 0 0 1px var(--field-focus-edge);
			}

			&:active {
				background: var(--menu-item-pressed, var(--menu-pressed));
			}

			&[aria-disabled='true'] {
				pointer-events: none;
				opacity: 0.45;
			}

			&[data-variant='destructive'] {
				color: var(--destructive);
			}

			/* A sheet's rows are 44 px touch targets. */
			&[data-layout='sheet'] {
				height: calc(var(--spacing) * 11);
			}

			& :global(svg) {
				flex-shrink: 0;
				width: calc(var(--spacing) * 4.5);
				height: calc(var(--spacing) * 4.5);
				pointer-events: none;
			}
		}

		.icon {
			display: flex;
			flex-shrink: 0;
			color: var(--muted-foreground);
		}

		/* An icon written inside the label sits before its text, like the `icon` snippet. */
		.label {
			flex: 1;
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;

			& :global(svg) {
				display: inline-block;
				margin-right: calc(var(--spacing) * 3);
				vertical-align: middle;
				color: var(--muted-foreground);
			}
		}

		.value {
			min-width: 0;
			max-width: 50%;
			overflow: hidden;
			text-overflow: ellipsis;
			color: var(--muted-foreground);
		}

		.menu-item :global(.chevron) {
			margin-right: calc(var(--spacing) * -1);
			color: var(--muted-foreground);
		}
	}
</style>
