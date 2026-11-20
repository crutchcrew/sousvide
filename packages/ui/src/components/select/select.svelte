<script lang="ts" module>
	import type { HTMLSelectAttributes } from 'svelte/elements'

	type Props = Omit<HTMLSelectAttributes, 'size' | 'style'>
</script>

<script lang="ts">
	import { ChevronDownIcon } from '@lucide/svelte'

	import '../../styles/control.css'

	let { class: className, value = $bindable(), children, ...rest }: Props = $props()
</script>

<span class="wrap">
	<select data-slot="select" class={['select', className]} bind:value {...rest}>
		{@render children?.()}
	</select>
	<ChevronDownIcon aria-hidden="true" />
</span>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.wrap {
			position: relative;
			display: inline-flex;
			width: 100%;

			& > :global(svg) {
				position: absolute;
				top: 50%;
				right: calc(var(--spacing) * 3.5);
				width: calc(var(--spacing) * 5);
				height: calc(var(--spacing) * 5);
				translate: 0 -50%;
				color: var(--muted-foreground);
				pointer-events: none;
			}

			&:has(:disabled) > :global(svg) {
				opacity: 0.45;
			}
		}

		.select {
			padding-right: calc(var(--spacing) * 11);
			appearance: none;
			cursor: pointer;
		}
	}
</style>
