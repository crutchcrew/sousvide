<script lang="ts">
	import type { ClassValue } from 'svelte/elements'

	let { class: className }: { class?: ClassValue } = $props()
</script>

<div role="separator" data-slot="menu-separator" class={['menu-separator', className]}></div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.menu-separator {
			flex-shrink: 0;
			height: 1px;
			margin: calc(var(--spacing) * 1.5) calc(var(--spacing) * 1);
			background: var(--border);
		}
	}
</style>
