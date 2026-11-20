<!-- A tonal note: information, a result, a warning or an error. -->
<script lang="ts" module>
	import type { Snippet } from 'svelte'

	interface Props {
		tone?: 'info' | 'ok' | 'warn' | 'error'
		/** `alert` announces at once, `status` politely; none for a note that is always on screen. */
		role?: 'alert' | 'status'
		/** Shown instead of the tone's icon, such as a spinner. */
		spinner?: boolean
		children: Snippet
	}
</script>

<script lang="ts">
	import { CheckIcon, CircleAlertIcon, InfoIcon, LoaderCircleIcon } from '@lucide/svelte'

	let { tone = 'info', role, spinner = false, children }: Props = $props()
</script>

<div class="notice" data-tone={tone} {role}>
	{#if spinner}
		<LoaderCircleIcon class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
	{:else if tone === 'ok'}
		<CheckIcon aria-hidden="true" />
	{:else if tone === 'warn' || tone === 'error'}
		<CircleAlertIcon aria-hidden="true" />
	{:else}
		<InfoIcon aria-hidden="true" />
	{/if}
	<div class="min-w-0">{@render children()}</div>
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.notice {
			--tone: var(--muted-foreground);
			display: flex;
			align-items: flex-start;
			gap: calc(var(--spacing) * 2.5);
			padding: calc(var(--spacing) * 3) calc(var(--spacing) * 3.5);
			border-radius: var(--radius-xl);
			background: var(--muted);
			font-size: var(--text-field-note);
			line-height: 1.45;
			color: var(--foreground);

			& > :global(svg) {
				flex: none;
				width: calc(var(--spacing) * 4.5);
				height: calc(var(--spacing) * 4.5);
				margin-top: 1px;
				color: var(--tone);
			}

			&[data-tone='ok'] {
				--tone: var(--success);
				background: var(--success-background);
			}

			&[data-tone='warn'] {
				--tone: var(--warning);
				background: color-mix(in oklab, var(--warning) 12%, transparent);
			}

			&[data-tone='error'] {
				--tone: var(--destructive);
				background: color-mix(in oklab, var(--destructive) 10%, transparent);
			}
		}
	}
</style>
