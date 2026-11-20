<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements'

	import { getDialog } from './dialog-state.svelte'

	type Props = Omit<HTMLAttributes<HTMLParagraphElement>, 'style'>

	let { id, class: className, children, ...rest }: Props = $props()

	const dialog = getDialog()

	/* The dialog points `aria-describedby` here only while this description is rendered. */
	$effect(() => {
		if (!dialog || id) {
			return
		}

		dialog.hasDescription = true

		return () => {
			dialog.hasDescription = false
		}
	})
</script>

<p
	id={id ?? (dialog && `${dialog.id}-description`)}
	data-slot="dialog-description"
	class={['dialog-description', className]}
	{...rest}
>
	{@render children?.()}
</p>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.dialog-description {
			margin: 0;
			font-size: var(--text-body);
			line-height: 1.5;
			color: var(--muted-foreground);
		}
	}
</style>
