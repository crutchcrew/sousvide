<script lang="ts">
	import type { Snippet } from 'svelte'

	import MenuItem, { type MenuItemProps } from './menu-item.svelte'

	type Props = Pick<MenuItemProps, 'variant' | 'icon' | 'value' | 'disabled' | 'class'> & {
		checked?: boolean | null
		children: Snippet
	}

	let { checked = $bindable(false), children, ...props }: Props = $props()
</script>

<!-- Stays open after toggling. -->
<MenuItem
	{...props}
	role="menuitemcheckbox"
	keepOpen
	checked={checked ?? false}
	onSelect={() => (checked = !checked)}
>
	{@render children()}
</MenuItem>
