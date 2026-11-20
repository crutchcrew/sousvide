<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements'

	import { getDialog } from './dialog-state.svelte'

	type Props = Omit<HTMLAttributes<HTMLHeadingElement>, 'style'>

	let { id, class: className, children, ...rest }: Props = $props()

	const dialog = getDialog()
</script>

<h2
	id={id ?? (dialog && `${dialog.id}-title`)}
	data-slot="dialog-title"
	class={['dialog-title', className]}
	{...rest}
>
	{@render children?.()}
</h2>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.dialog-title {
			margin: 0;
			font-size: var(--text-heading);
			line-height: 1.3;
			font-weight: var(--text-heading--font-weight);
		}
	}
</style>
