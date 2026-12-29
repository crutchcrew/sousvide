<script lang="ts" module>
	import type { HTMLInputAttributes } from 'svelte/elements'

	type Props = Omit<HTMLInputAttributes, 'size' | 'style'> & {
		/** Names the reveal control while the password is hidden. */
		showLabel?: string
		/** Names the reveal control while the password is shown. */
		hideLabel?: string
	}
</script>

<script lang="ts">
	import { EyeIcon, EyeOffIcon } from '@lucide/svelte'
	import { tick } from 'svelte'

	import '../../styles/control.css'

	let {
		class: className,
		value = $bindable(),
		id,
		type,
		showLabel = 'Show password',
		hideLabel = 'Hide password',
		...rest
	}: Props = $props()

	const generatedId = $props.id()

	let element = $state<HTMLInputElement>()

	let revealed = $state(false)

	/* A password field owns its reveal control, so every consumer gets one without wiring. */
	const hasReveal = $derived(type === 'password')

	const inputId = $derived(id ?? (hasReveal ? generatedId : undefined))

	/* Swapping the type makes some browsers drop the selection, so put it back. */
	async function toggle() {
		if (!element) {
			return
		}

		const { selectionStart, selectionEnd, selectionDirection } = element

		revealed = !revealed

		await tick()

		element.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined)
		element.focus()
	}
</script>

{#snippet control()}
	<input
		bind:this={element}
		data-slot="input"
		data-reveal={hasReveal || undefined}
		id={inputId}
		type={hasReveal && revealed ? 'text' : type}
		class={['input', className]}
		bind:value
		{...rest}
	/>
{/snippet}

{#if hasReveal}
	<div data-slot="input-group" class="group">
		{@render control()}
		<button
			type="button"
			data-slot="input-reveal"
			class="reveal"
			aria-label={revealed ? hideLabel : showLabel}
			aria-controls={inputId}
			disabled={rest.disabled}
			onclick={toggle}
		>
			{#if revealed}
				<EyeOffIcon aria-hidden="true" />
			{:else}
				<EyeIcon aria-hidden="true" />
			{/if}
		</button>
	</div>
{:else}
	{@render control()}
{/if}

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.input {
			&[data-reveal] {
				padding-right: calc(var(--spacing) * 11);
			}

			&::file-selector-button {
				display: inline-flex;
				height: calc(var(--spacing) * 7);
				border: 0;
				background: transparent;
				font-size: var(--text-label);
				font-weight: var(--text-label--font-weight);
				color: var(--foreground);
			}
		}

		.group {
			position: relative;
			width: 100%;
			min-width: 0;
		}

		.reveal {
			position: absolute;
			top: calc(var(--spacing) * 1);
			right: calc(var(--spacing) * 1);
			display: inline-flex;
			align-items: center;
			justify-content: center;
			width: calc(var(--spacing) * 8);
			height: calc(var(--spacing) * 8);
			border-radius: calc(infinity * 1px);
			color: var(--muted-foreground);
			outline: none;
			transition-property: background-color, color;
			transition-duration: var(--duration-hover);

			@media (hover: hover) {
				&:hover {
					background: var(--muted);
					color: var(--foreground);
				}
			}

			&:focus-visible {
				box-shadow: 0 0 0 3px var(--ring);
			}

			&:disabled {
				pointer-events: none;
				opacity: 0.45;
			}

			/* A finger gets the whole 40 px height at the field's edge. */
			@media (pointer: coarse) {
				top: 0;
				right: 0;
				width: calc(var(--spacing) * 11);
				height: calc(var(--spacing) * 10);
			}

			& :global(svg) {
				width: calc(var(--spacing) * 4.5);
				height: calc(var(--spacing) * 4.5);
			}
		}
	}
</style>
