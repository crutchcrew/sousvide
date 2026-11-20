<script lang="ts">
	import type { Snippet } from 'svelte'
	import type { HTMLButtonAttributes } from 'svelte/elements'

	import { getMenu } from './menu-state.svelte'

	let { child }: { child: Snippet<[{ props: HTMLButtonAttributes }]> } = $props()

	const menu = getMenu()

	const triggerProps = $derived<HTMLButtonAttributes>({
		'aria-haspopup': 'menu',
		'aria-expanded': menu.open,
		'aria-controls': menu.panel?.id,
		onclick(event) {
			// Enter, Space and screen readers (VoiceOver) click with `detail === 0`.
			menu.trigger = event.currentTarget
			menu.toggle(event.detail === 0)
		},
		onkeydown(event) {
			if (event.key !== 'ArrowDown') {
				return
			}

			event.preventDefault()
			menu.trigger = event.currentTarget

			if (menu.open) {
				menu.move('first')
			} else {
				menu.show(true)
			}
		},
	})
</script>

{@render child({ props: triggerProps })}
