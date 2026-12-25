<script lang="ts" module>
	import type { HTMLDialogAttributes } from 'svelte/elements'

	type Props = Omit<HTMLDialogAttributes, 'style'> & {
		/** `md` is the 400 px confirmation panel, `lg` 512 px; both stay 16 px inside the viewport. */
		size?: 'md' | 'lg'
		/** The `<dialog>` element, for `showModal()`/`close()`. */
		ref?: HTMLDialogElement | null
	}
</script>

<script lang="ts">
	import { DialogState, setDialog } from './dialog-state.svelte'

	let {
		size = 'md',
		class: className,
		ref = $bindable(null),
		children,
		'aria-labelledby': labelledBy,
		'aria-describedby': describedBy,
		closedby = 'any',
		...rest
	}: Props = $props()

	const id = $props.id()

	const dialog = new DialogState(id)

	setDialog(dialog)

	/*
	 * A description reports itself only once it mounts, which never happens without JavaScript, so
	 * the server-rendered dialog points at the description's id, as a dialog that has one needs.
	 */
	let mounted = $state(false)

	$effect(() => {
		mounted = true
	})

	/* Browsers let Tab leave a modal dialog for their own UI (and the page's <body>): wrap it instead. */
	function wrapTab(event: KeyboardEvent) {
		if (event.key !== 'Tab' || !ref) {
			return
		}

		// Hidden inputs and controls in collapsed containers can't take focus, so they can't end the cycle.
		const tabbable = [
			...ref.querySelectorAll<HTMLElement>(
				'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
			),
		].filter((element) => element.checkVisibility())

		const [first] = tabbable
		const last = tabbable.at(-1)

		if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
			event.preventDefault()
			;(event.shiftKey ? last : first)?.focus()
		}
	}
</script>

<!--
	A native modal `<dialog>`: `showModal()` traps focus and restores it to the opener, Escape and
	`closedby="any"` close it, and the handlers cover browsers without `closedby`. With
	`closedby="none"` only the owner's `close()` does. The element is transparent; `DialogContent`
	draws the surface.
-->
<dialog
	bind:this={ref}
	data-slot="dialog"
	data-size={size}
	class={['dialog', className]}
	{closedby}
	onkeydown={wrapTab}
	oncancel={(event) => {
		if (closedby === 'none' && event.target === ref) {
			event.preventDefault()
		}
	}}
	onclick={(event) => {
		if (event.target === ref && closedby === 'any') {
			ref?.close()
		}
	}}
	aria-labelledby={labelledBy ?? `${dialog.id}-title`}
	aria-describedby={describedBy ??
		(!mounted || dialog.hasDescription ? `${dialog.id}-description` : undefined)}
	{...rest}
>
	{@render children?.()}
</dialog>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		/* Tailwind's preflight zeroes the margin, so `margin: auto` is what centers it. */
		.dialog {
			width: calc(100% - 2rem);
			max-width: 25rem;
			max-height: calc(100% - 2rem);
			margin: auto;
			padding: 0;
			overflow: visible;
			border: 0;
			border-radius: 0;
			background: transparent;
			color: var(--foreground);
			outline: none;

			&::backdrop {
				background: var(--overlay);
			}
		}

		.dialog[data-size='lg'] {
			max-width: 32rem;
		}
	}
</style>
