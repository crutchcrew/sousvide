<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements'

	/* A placeholder block; its shape and size come from `class`. */
	type Props = HTMLAttributes<HTMLDivElement>

	let { class: className, ...rest }: Props = $props()
</script>

<div data-slot="skeleton" aria-hidden="true" class={['skeleton', className]} {...rest}></div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.skeleton {
			display: block;
			border-radius: var(--radius-lg);
			background: var(--skeleton);
			animation: skeleton-pulse 2s var(--ease-in-out) infinite;

			@media (prefers-reduced-motion: reduce) {
				animation: none;
			}
		}
	}

	@keyframes skeleton-pulse {
		50% {
			opacity: 0.5;
		}
	}
</style>
