<script lang="ts">
	import type { Snippet } from 'svelte'

	import MenuItem, { type MenuItemProps } from './menu-item.svelte'

	type Props = Pick<
		MenuItemProps,
		'variant' | 'icon' | 'value' | 'disabled' | 'class' | 'onSelect'
	> & {
		checked: boolean | null
		children: Snippet
	}

	let { checked, children, ...props }: Props = $props()
</script>

<!-- Picking a radio closes the menu. -->
<MenuItem {...props} role="menuitemradio" checked={checked ?? false}>{@render children()}</MenuItem>
