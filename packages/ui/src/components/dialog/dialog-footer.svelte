<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements'

	type Props = Omit<HTMLAttributes<HTMLDivElement>, 'style'>

	let { class: className, children, ...rest }: Props = $props()
</script>

<div data-slot="dialog-footer" class={['dialog-footer', className]} {...rest}>
	{@render children?.()}
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.dialog-footer {
			display: flex;
			flex-wrap: wrap;
			justify-content: flex-end;
			gap: calc(var(--spacing) * 2);
			margin-top: calc(var(--spacing) * 4);
		}
	}
</style>
