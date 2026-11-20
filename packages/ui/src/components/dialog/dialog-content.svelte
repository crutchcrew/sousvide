<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements'

	type Props = Omit<HTMLAttributes<HTMLDivElement>, 'style'>

	let { class: className, children, ...rest }: Props = $props()
</script>

<div data-slot="dialog-content" class={['dialog-content', className]} {...rest}>
	{@render children?.()}
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.dialog-content {
			position: relative;
			display: flex;
			flex-direction: column;
			gap: calc(var(--spacing) * 2);
			max-height: inherit;
			overflow-y: auto;
			padding: calc(var(--spacing) * 6);
			border: var(--surface-raised-edge-width) solid var(--surface-raised-edge);
			border-radius: var(--radius-panel);
			background: var(--surface-raised);
			color: var(--foreground);
			box-shadow: var(--panel-lift);
		}
	}
</style>
