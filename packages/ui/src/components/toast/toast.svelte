<script lang="ts">
	import { Button } from '../button'
	import type { ToastItem } from './toast-state.svelte'

	let {
		item,
		onDismiss,
		onPause,
		onResume,
	}: { item: ToastItem; onDismiss: () => void; onPause: () => void; onResume: () => void } =
		$props()

	let hovered = false

	let focused = false

	function resumeIfIdle() {
		if (!hovered && !focused) {
			onResume()
		}
	}

	async function act(event: MouseEvent) {
		const { href, onclick } = item.action ?? {}

		/* A link-only action keeps native navigation (modified clicks, new tabs); the toast just dismisses. */
		if (!onclick) {
			onDismiss()

			return
		}

		/* A handler can cancel navigation, so run it first and navigate ourselves. */
		if (href) {
			event.preventDefault()
		}

		try {
			/* A rejection counts like `false`: keep the toast and stay put. */
			if ((await onclick()) === false) {
				return
			}
		} catch {
			return
		}

		if (href) {
			globalThis.location.assign(href)
		}

		onDismiss()
	}
</script>

<!-- Hovering pauses the timer as a pointer convenience; the focus handlers do the same for the keyboard. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	data-slot="toast"
	data-action={item.action?.label ? '' : undefined}
	class="toast"
	onmouseenter={() => {
		hovered = true
		onPause()
	}}
	onmouseleave={() => {
		hovered = false
		resumeIfIdle()
	}}
	onfocusin={() => {
		focused = true
		onPause()
	}}
	onfocusout={(event) => {
		if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
			focused = false
			resumeIfIdle()
		}
	}}
>
	<span class="message">{item.message}</span>
	{#if item.action?.label}
		{#if item.action.href}
			<Button variant="ghost" href={item.action.href} data-slot="toast-action" onclick={act}>
				{item.action.label}
			</Button>
		{:else}
			<Button variant="ghost" data-slot="toast-action" onclick={act}>{item.action.label}</Button>
		{/if}
	{/if}
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.toast {
			box-sizing: border-box;
			display: inline-flex;
			flex-shrink: 0;
			align-items: center;
			gap: calc(var(--spacing) * 4);
			max-width: 100%;
			height: calc(var(--spacing) * 13);
			padding-inline: calc(var(--spacing) * 4);
			border: var(--surface-raised-edge-width) solid var(--surface-raised-edge);
			border-radius: var(--radius-xl);
			background: var(--surface-raised);
			font-size: var(--text-body);
			line-height: var(--text-body--line-height);
			color: var(--foreground);
			box-shadow: var(--panel-lift);
			pointer-events: auto;

			&[data-action] {
				padding-right: calc(var(--spacing) * 2);
			}

			/* The action's 44 px hit area reaches past its 36 px pill. */
			& :global([data-slot='toast-action']) {
				font-size: var(--text-body);
				font-weight: 600;

				&::after {
					content: '';
					position: absolute;
					inset-inline: 0;
					top: 50%;
					height: calc(var(--spacing) * 11);
					translate: 0 -50%;
				}
			}
		}

		.message {
			min-width: 0;
			overflow-wrap: anywhere;
		}
	}
</style>
