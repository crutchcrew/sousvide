<!-- Renders its row in place and registers its children with the menu as a drill-down view. -->
<script lang="ts">
	import type { Snippet } from 'svelte'
	import type { ClassValue } from 'svelte/elements'

	import MenuItem from './menu-item.svelte'
	import { getMenu } from './menu-state.svelte'

	let {
		label,
		hint,
		title,
		children,
		class: className,
	}: {
		label: Snippet | string
		hint?: string | null
		title: string
		children: Snippet
		class?: ClassValue
	} = $props()

	const menu = getMenu()

	const id = $props.id()

	$effect(() => {
		menu.views.set(id, { title, children })
	})
</script>

<MenuItem
	keepOpen
	hasPopup
	value={hint}
	class={className}
	onSelect={() => void menu.enter([...menu.path, id])}
>
	{#if typeof label === 'string'}{label}{:else}{@render label()}{/if}
</MenuItem>
