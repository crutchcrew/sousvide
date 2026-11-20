<!--
	The invitation code field: one real input laid over six cells that only display its value, so typing,
	caret keys, selection, native paste and autofill all work. A whole link or a legacy token pasted into
	it goes to the parent to check; a part of a code is inserted at the caret.
-->
<script lang="ts">
	import { INVITATION_LENGTH, parseInvitation, pastedInvitationText } from '#/lib/invitation-code'

	interface Props {
		id: string
		/** The form field the letters post as; left out while the form posts something else in their place. */
		name?: string
		value: string
		/** Set while a check runs or retries are paused; the field keeps its value but can't be edited. */
		readonly?: boolean
		busy?: boolean
		invalid?: boolean
		describedby?: string
		/** A whole code, link or legacy token was pasted: check it now. */
		onpastecode: (input: string) => void
		/** What a paste or keystroke refused, for the helper line; empty clears it. */
		onnotice: (message: string) => void
		/** Typing changes the code, so an earlier failure no longer applies. */
		onedit: () => void
	}

	let {
		id,
		name,
		value = $bindable(),
		readonly = false,
		busy = false,
		invalid = false,
		describedby,
		onpastecode,
		onnotice,
		onedit,
	}: Props = $props()

	let input = $state<HTMLInputElement>()

	let focused = $state(false)

	let selection = $state({ start: 0, end: 0 })

	const cells = $derived(
		Array.from({ length: INVITATION_LENGTH }, (_, index) => ({
			letter: value[index] ?? '',
			active:
				focused &&
				selection.start === selection.end &&
				index === Math.min(selection.start, INVITATION_LENGTH - 1),
			selected: focused && index >= selection.start && index < selection.end,
		})),
	)

	function readSelection() {
		if (input) {
			selection = { start: input.selectionStart ?? 0, end: input.selectionEnd ?? 0 }
		}
	}

	function setValue(next: string, caret: number) {
		value = next

		// The input's own value updates after this tick; the caret must wait for it.
		queueMicrotask(() => {
			input?.setSelectionRange(caret, caret)
			readSelection()
		})
	}

	/* Letters only, upper case; spaces and hyphens are dropped, anything else is refused with a note. */
	function oninput(event: Event & { currentTarget: HTMLInputElement }) {
		const raw = event.currentTarget.value
		const withoutSeparators = raw.replaceAll(/[\s-]/gu, '')
		const letters = withoutSeparators.replaceAll(/[^A-Za-z]/gu, '')
		const clean = letters.toUpperCase().slice(0, INVITATION_LENGTH)

		onedit()
		onnotice(letters.length === withoutSeparators.length ? '' : 'Codes use letters only.')

		if (clean === raw) {
			value = clean
			readSelection()

			return
		}

		// Keep the caret where it was, less what was dropped before it.
		const caret = Math.max(
			0,
			Math.min(
				(event.currentTarget.selectionStart ?? 0) - (raw.length - clean.length),
				clean.length,
			),
		)

		setValue(clean, caret)
	}

	/*
	 * The paste is read before it is cleaned: a link or a 22-character token is checked as it is, never cut
	 * down to six letters. Anything else must be letters, or it is refused and the field left as it was.
	 */
	function onpaste(event: ClipboardEvent) {
		event.preventDefault()

		const text = event.clipboardData?.getData('text') ?? ''
		const parsed = parseInvitation(text)

		if (parsed) {
			onpastecode(text)

			return
		}

		const piece = pastedInvitationText(text)

		if (piece === '') {
			onnotice('Nothing to paste.')

			return
		}

		if (!/^[A-Za-z]+$/u.test(piece)) {
			onnotice('Codes use letters only. Check what you copied.')

			return
		}

		const start = input?.selectionStart ?? value.length
		const end = input?.selectionEnd ?? start
		const next = value.slice(0, start) + piece.toUpperCase() + value.slice(end)

		if (next.length > INVITATION_LENGTH) {
			onnotice(`That would be more than ${INVITATION_LENGTH} letters.`)

			return
		}

		onedit()
		onnotice('')
		setValue(next, start + piece.length)
	}

	/* The input covers the cells, so a click lands on it: put the caret in the cell under the pointer instead. */
	function onclick(event: MouseEvent) {
		input?.focus()

		const cell = document
			.elementsFromPoint(event.clientX, event.clientY)
			.find((element) => element instanceof HTMLElement && element.dataset.cell !== undefined)

		if (cell instanceof HTMLElement && !event.shiftKey) {
			const index = Math.min(Number(cell.dataset.cell), value.length)

			input?.setSelectionRange(index, index)
		}

		readSelection()
	}

	function onselectionchange() {
		if (document.activeElement === input) {
			readSelection()
		}
	}

	$effect(() => {
		document.addEventListener('selectionchange', onselectionchange)

		return () => document.removeEventListener('selectionchange', onselectionchange)
	})
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -- keyboard users act on the real input inside -->
<div
	class="group/otp relative flex flex-col"
	aria-invalid={invalid ? 'true' : undefined}
	data-busy={busy ? '' : undefined}
	{onclick}
>
	<input
		bind:this={input}
		{id}
		{name}
		class="absolute inset-0 z-2 size-full cursor-text text-body-lg caret-transparent opacity-0 outline-none"
		maxlength={INVITATION_LENGTH}
		autocomplete="one-time-code"
		autocapitalize="characters"
		autocorrect="off"
		spellcheck="false"
		inputmode="text"
		required
		{readonly}
		aria-invalid={invalid ? 'true' : undefined}
		aria-busy={busy ? 'true' : undefined}
		aria-describedby={describedby}
		{value}
		{oninput}
		{onpaste}
		onkeyup={readSelection}
		onselect={readSelection}
		onmouseup={readSelection}
		onfocus={() => {
			focused = true
			readSelection()
		}}
		onblur={() => (focused = false)}
	/>
	<div class="flex justify-center gap-2" aria-hidden="true">
		{#each cells as cell, index (index)}
			<span
				data-cell={index}
				data-active={cell.active ? '' : undefined}
				data-selected={cell.selected ? '' : undefined}
				class="relative flex h-14 max-w-16 min-w-0 flex-1 items-center justify-center rounded-[10px] bg-surface-sunken font-mono text-2xl font-semibold transition-[background-color,box-shadow] duration-hover group-aria-invalid/otp:shadow-[inset_0_0_0_1px_var(--destructive)] group-data-busy/otp:opacity-60 data-active:bg-field-focus-fill data-active:shadow-[var(--field-focus-inset)] data-active:ring-3 data-active:ring-ring data-selected:bg-foreground/18 motion-reduce:transition-none"
			>
				{cell.letter}
				{#if cell.active && cell.letter === ''}
					<span class="absolute h-6 w-0.5 bg-foreground"></span>
				{/if}
			</span>
		{/each}
	</div>
</div>
