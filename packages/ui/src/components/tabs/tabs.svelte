<script lang="ts" module>
	import type { HTMLAttributes } from 'svelte/elements'

	type Props = Omit<HTMLAttributes<HTMLDivElement>, 'style' | 'role'> & {
		/** Names the tab list. */
		label: string
		/** `segmented` is a pill track with a raised thumb; `underline` marks the selected tab with a rule. */
		variant?: 'segmented' | 'underline'
		/** The segmented track's height: `md` 48 px, `sm` 36 px. */
		size?: 'sm' | 'md'
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte'

	let {
		label,
		variant = 'segmented',
		size = 'md',
		class: className,
		children,
		onkeydown,
		...rest
	}: Props = $props()

	let track = $state<HTMLDivElement>()

	let root = $state<HTMLDivElement>()

	const TABS = '[role="tab"]:not(:disabled):not([aria-disabled="true"])'

	/* Exactly one enabled tab is the list's tab stop. */
	function setStop(list: HTMLElement, stop: HTMLElement) {
		for (const tab of list.querySelectorAll<HTMLElement>('[role="tab"]')) {
			tab.setAttribute('tabindex', tab === stop ? '0' : '-1')
		}
	}

	/* The tab the keyboard is on, else the selected one, among the given enabled tabs. */
	function focusedOrSelected(tabs: HTMLElement[]): HTMLElement | undefined {
		return (
			tabs.find((tab) => tab === document.activeElement) ??
			tabs.find((tab) => tab.getAttribute('aria-selected') === 'true')
		)
	}

	/* The focused or selected enabled tab is the stop; otherwise the first enabled tab is. */
	function ensureEntry(list: HTMLElement) {
		const tabs = [...list.querySelectorAll<HTMLElement>(TABS)]
		const stop = focusedOrSelected(tabs) ?? tabs[0]

		if (stop) {
			setStop(list, stop)
		}
	}

	onMount(() => {
		const list = root

		if (!list) {
			return
		}

		ensureEntry(list)

		const observer = new MutationObserver(() => ensureEntry(list))
		observer.observe(list, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ['aria-selected', 'disabled', 'aria-disabled'],
		})

		return () => observer.disconnect()
	})

	/* Scroll only this row: scrollIntoView can also move the page vertically. */
	function reveal(scroller: HTMLElement, target: HTMLElement | null) {
		if (!target) {
			return
		}

		const row = scroller.getBoundingClientRect()
		const tab = target.getBoundingClientRect()
		const inset = 3
		const left = tab.left - row.left - inset
		const right = tab.right - row.right + inset

		if (left < 0 || right > 0) {
			scroller.scrollBy({ left: left < 0 ? left : right, behavior: 'instant' })
		}
	}

	onMount(() => {
		if (!track) {
			return
		}

		const scroller: HTMLElement = track

		function revealSelected() {
			reveal(scroller, focusedOrSelected([...scroller.querySelectorAll<HTMLElement>(TABS)]) ?? null)
		}

		revealSelected()

		const resize = new ResizeObserver(revealSelected)
		const selection = new MutationObserver(revealSelected)

		resize.observe(scroller)
		selection.observe(scroller, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ['aria-selected'],
		})

		return () => {
			resize.disconnect()
			selection.disconnect()
		}
	})

	function nextIndex({
		key,
		index,
		last,
		rtl,
	}: {
		key: string
		index: number
		last: number
		rtl: boolean
	}) {
		switch (key) {
			case 'ArrowRight': {
				return index + (rtl ? -1 : 1)
			}

			case 'ArrowLeft': {
				return index + (rtl ? 1 : -1)
			}

			case 'Home': {
				return 0
			}

			case 'End': {
				return last
			}

			default: {
				return null
			}
		}
	}

	/*
	 * Arrow keys, Home and End move between tabs. A button tab is selected as it takes focus; a link
	 * tab only takes focus, and Enter follows it.
	 */
	function handleKeydown(event: KeyboardEvent & { currentTarget: HTMLDivElement }) {
		onkeydown?.(event)

		if (event.defaultPrevented) {
			return
		}

		const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>(TABS)]

		const index = event.target instanceof HTMLElement ? tabs.indexOf(event.target) : -1

		if (index === -1) {
			return
		}

		const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
		const next = nextIndex({ key: event.key, index, last: tabs.length - 1, rtl })

		if (next === null) {
			return
		}

		event.preventDefault()

		const target = tabs[(next + tabs.length) % tabs.length]

		if (!target) {
			return
		}

		/* The stop follows focus, so Tab leaves the list from the tab the keyboard is on. */
		setStop(event.currentTarget, target)
		target.focus({ preventScroll: true })

		if (track) {
			reveal(track, target)
		}

		if (target instanceof HTMLButtonElement) {
			target.click()
		}
	}
</script>

<div
	bind:this={root}
	role="tablist"
	aria-label={label}
	data-slot="tabs"
	data-variant={variant}
	data-size={variant === 'segmented' ? size : undefined}
	class={['tabs', className]}
	onkeydown={handleKeydown}
	{...rest}
>
	{#if variant === 'underline'}
		<div bind:this={track} class="track">
			{@render children?.()}
		</div>
	{:else}
		{@render children?.()}
	{/if}
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.tabs {
			color: var(--muted-foreground);
		}

		.tabs[data-variant='segmented'] {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			width: fit-content;
			height: calc(var(--spacing) * 12);
			padding: 3px;
			border-radius: var(--radius-3xl);
			background: var(--muted);

			&[data-size='sm'] {
				height: calc(var(--spacing) * 9);
			}
		}

		.tabs[data-variant='underline'] {
			display: flex;
			min-width: 0;
			border-bottom: 1px solid var(--border);
			font-family: var(--font-tabs);
		}

		/* The row scrolls sideways without a scrollbar; the 3 px inset keeps focus halos inside it. */
		.track {
			display: flex;
			flex: 1;
			align-items: stretch;
			gap: calc(var(--spacing) * 6);
			min-width: 0;
			margin: -3px;
			padding: 3px;
			overflow-x: auto;
			overscroll-behavior-x: contain;
			scrollbar-width: none;

			&::-webkit-scrollbar {
				display: none;
			}
		}
	}
</style>
