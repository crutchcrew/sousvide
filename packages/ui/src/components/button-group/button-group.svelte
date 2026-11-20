<script lang="ts" module>
	import type { HTMLAttributes } from 'svelte/elements'

	/* Styling goes through the data attributes, so no inline style. */
	type ButtonGroupProps = Omit<HTMLAttributes<HTMLDivElement>, 'style'>
</script>

<script lang="ts">
	let { class: className, children, ...rest }: ButtonGroupProps = $props()
</script>

<div role="group" data-slot="button-group" class={['button-group', className]} {...rest}>
	{@render children?.()}
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.button-group {
			display: inline-flex;
			flex-shrink: 0;
			align-items: center;
		}

		/* Segments are square inside the group; only the ends keep the pill rounding. */
		.button-group > :global([data-slot='button']) {
			border-radius: 0;

			&:first-child {
				border-start-start-radius: calc(infinity * 1px);
				border-end-start-radius: calc(infinity * 1px);
			}

			&:last-child {
				border-start-end-radius: calc(infinity * 1px);
				border-end-end-radius: calc(infinity * 1px);
			}

			/* A pressed segment would shrink away from the seam and show the page through it. */
			&:active::before {
				scale: none;
			}

			/* The focus ring sits on ::before, so a focused segment must paint above the next one. */
			&:focus-visible {
				z-index: 10;
			}
		}

		/*
		 * A 1 × 20 px hairline centered on the pill separates segments. It lives on the following
		 * segment's ::after, above the ::before fill, and tints the label color: the border token all
		 * but vanishes on the secondary fill and glares on the primary one.
		 */
		.button-group > :global([data-slot='button'] + [data-slot='button'])::after {
			content: '';
			position: absolute;
			top: 50%;
			left: 0;
			width: 1px;
			height: calc(var(--spacing) * 5);
			translate: 0 -50%;
			background: color-mix(in oklab, currentColor 20%, transparent);
		}

		/* The ring already outlines the focused segment, so the hairline on either side of it hides. */
		.button-group
			> :global(
				:is(
					[data-slot='button']:focus-visible,
					[data-slot='button']:focus-visible + [data-slot='button']
				)
			)::after {
			display: none;
		}
	}
</style>
