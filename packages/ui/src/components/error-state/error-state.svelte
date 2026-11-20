<script lang="ts" module>
	import type { Snippet } from 'svelte'
	import type { HTMLAttributes } from 'svelte/elements'

	/*
	 * Something went wrong and the page can't show what was asked for: what happened and a way out.
	 * `code` swaps the icon for the big status numeral of the 404/500 pages.
	 */
	type Props = HTMLAttributes<HTMLElement> & {
		title: string
		description?: string | null
		code?: number | null
		/** 1 when the error is the whole page; 2 inside a page with a heading. */
		level?: 1 | 2
		icon?: Snippet
		actions?: Snippet
	}
</script>

<script lang="ts">
	import { TriangleAlertIcon } from '@lucide/svelte'

	import { EmptyState } from '../empty-state'

	let { title, description, code, level = 2, icon, actions, ...rest }: Props = $props()
</script>

{#snippet numeral()}
	<p class="code" aria-hidden="true">{code}</p>
{/snippet}

{#snippet defaultIcon()}
	{#if icon}
		{@render icon()}
	{:else}
		<TriangleAlertIcon />
	{/if}
{/snippet}

<EmptyState
	data-slot="error-state"
	{title}
	{description}
	{level}
	leading={code ? numeral : undefined}
	icon={code ? undefined : defaultIcon}
	{actions}
	{...rest}
/>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.code {
			margin: 0 0 calc(var(--spacing) * 2);
			background: var(--status-code);
			background-clip: text;
			-webkit-text-fill-color: transparent;
			font-size: var(--text-status-code);
			line-height: 1;
			font-weight: 700;
			letter-spacing: -0.04em;
			font-variant-numeric: tabular-nums;

			@variant tablet {
				font-size: var(--text-status-code-lg);
			}
		}
	}
</style>
