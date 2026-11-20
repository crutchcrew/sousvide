<script lang="ts">
	import type { HTMLTextareaAttributes } from 'svelte/elements'

	import '../../styles/control.css'

	type Props = Omit<HTMLTextareaAttributes, 'style'>

	let { class: className, value = $bindable(), rows = 3, ...rest }: Props = $props()
</script>

<textarea data-slot="textarea" class={['textarea', className]} {rows} bind:value {...rest}
></textarea>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.textarea {
			min-height: calc(var(--spacing) * 22);
			padding: calc(var(--spacing) * 2.5) calc(var(--spacing) * 4);
			border-radius: var(--radius-panel);
			line-height: 1.5;
			resize: none;
		}
	}
</style>
