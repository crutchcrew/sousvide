<script lang="ts" module>
	import type { Snippet } from 'svelte'
	import type { HTMLAttributes } from 'svelte/elements'

	/*
	 * A view with nothing to show yet: an icon (or any `leading` content), the title, a description
	 * with a reading width, and `actions` (large `Button`s). A Svelte component, so islands render it
	 * too; Astro passes its `icon`, `leading` and `actions` slots as the snippets of the same name.
	 */
	type Props = HTMLAttributes<HTMLElement> & {
		title: string
		description?: string | null
		/** 1 when the state is the whole page (the 404 page); 2 inside a page with a heading. */
		level?: 1 | 2
		/** Replaces `icon`, such as the big status numeral of an error page. */
		leading?: Snippet
		icon?: Snippet
		actions?: Snippet
	}
</script>

<script lang="ts">
	let {
		title,
		description,
		level = 2,
		class: className,
		leading,
		icon,
		actions,
		...rest
	}: Props = $props()
</script>

<section data-slot="empty-state" class={['empty-state', className]} {...rest}>
	{#if leading}
		{@render leading()}
	{:else if icon}
		<div aria-hidden="true" class="icon">
			{@render icon()}
		</div>
	{/if}
	<svelte:element this={`h${level}`} class="title">{title}</svelte:element>
	{#if description}
		<p class="description">{description}</p>
	{/if}
	{#if actions}
		<div class="actions">
			{@render actions()}
		</div>
	{/if}
</section>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.empty-state {
			display: flex;
			flex-direction: column;
			align-items: center;
			justify-content: center;
			gap: calc(var(--spacing) * 2);
			width: 100%;
			padding: calc(var(--spacing) * 12) calc(var(--spacing) * 6);
			text-align: center;
			color: var(--foreground);
		}

		.icon {
			display: flex;
			flex-shrink: 0;
			align-items: center;
			justify-content: center;
			width: calc(var(--spacing) * 20);
			height: calc(var(--spacing) * 20);
			margin-bottom: calc(var(--spacing) * 2);
			border-radius: calc(infinity * 1px);
			background: var(--muted);
			color: var(--muted-foreground);

			& :global(svg) {
				width: calc(var(--spacing) * 9);
				height: calc(var(--spacing) * 9);
				stroke-width: 1.75;
			}
		}

		.title {
			max-width: 100%;
			margin: 0;
			overflow-wrap: break-word;
			font-size: var(--text-empty-title);
			line-height: var(--text-empty-title--line-height);
			font-weight: var(--text-empty-title--font-weight);
			letter-spacing: var(--text-empty-title--letter-spacing);
		}

		.description {
			max-width: 26.25rem;
			margin: 0;
			overflow-wrap: break-word;
			font-size: var(--text-body-lg);
			line-height: var(--text-body-lg--line-height);
			color: var(--muted-foreground);
		}

		.actions {
			display: flex;
			flex-wrap: wrap;
			justify-content: center;
			gap: calc(var(--spacing) * 2);
			max-width: 100%;
			margin-top: calc(var(--spacing) * 2);
		}
	}
</style>
