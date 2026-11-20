<script lang="ts">
	import type { Snippet } from 'svelte'
	import type { ClassValue } from 'svelte/elements'

	/* A non-interactive heading inside a menu: the account name above its items, or a muted section label. */
	let {
		variant = 'heading',
		class: className,
		children,
	}: { variant?: 'heading' | 'muted'; class?: ClassValue; children?: Snippet } = $props()
</script>

<div
	role="presentation"
	data-slot="menu-label"
	data-variant={variant}
	class={['menu-label', className]}
>
	{@render children?.()}
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.menu-label {
			padding: calc(var(--spacing) * 2) calc(var(--spacing) * 2.5) calc(var(--spacing) * 1.5);
			overflow: hidden;
			font-size: var(--text-menu-heading);
			line-height: var(--text-menu-heading--line-height);
			font-weight: 600;
			white-space: nowrap;
			text-overflow: ellipsis;
			color: var(--foreground);

			&[data-variant='muted'] {
				padding-bottom: calc(var(--spacing) * 1);
				font-size: var(--text-caption);
				line-height: var(--text-caption--line-height);
				color: var(--muted-foreground);
			}
		}
	}
</style>
