<script lang="ts">
	import type { Snippet } from 'svelte'

	import { createMenu } from './menu-state.svelte'

	let {
		open = $bindable(false),
		swallowOutsideClick = false,
		children,
	}: {
		open?: boolean
		/** A press outside only closes the menu: the click doesn't reach what was pressed (the video under the player settings). */
		swallowOutsideClick?: boolean
		children: Snippet
	} = $props()

	const menu = createMenu(
		() => open,
		(value) => (open = value),
	)

	$effect.pre(() => {
		menu.swallowOutsideClick = swallowOutsideClick
	})

	$effect(() => {
		if (!open) {
			return
		}

		return menu.listen()
	})
</script>

{@render children()}
