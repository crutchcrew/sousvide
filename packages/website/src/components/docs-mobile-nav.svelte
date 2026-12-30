<!-- A button that opens a left-anchored sheet: the docs sidebar on narrow screens, or any navigation. -->
<script module lang="ts">
	export const docsMobileNavKeys = ['docs.navigation', 'docs.openMenu', 'docs.closeMenu'] as const
</script>

<script lang="ts">
	import { XIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Dialog, DialogContent, DialogTitle } from '@sousvide/ui/dialog'
	import type { Snippet } from 'svelte'

	let {
		messages,
		title = messages['docs.navigation'],
		class: className,
		children,
		brand,
	}: {
		messages: Record<(typeof docsMobileNavKeys)[number], string>
		/** The sheet's accessible name. */
		title?: string
		class?: string
		/** The content of the sheet: a navigation. */
		children: Snippet
		/** The logo in the sheet's head. */
		brand?: Snippet
	} = $props()

	let dialog = $state<HTMLDialogElement | null>(null)

	let open = $state(false)

	function closed() {
		open = false
	}

	$effect(() => {
		const sheet = dialog

		if (!sheet) {
			return
		}

		function closeOnLink(event: MouseEvent) {
			if (
				event.defaultPrevented ||
				event.button !== 0 ||
				event.metaKey ||
				event.ctrlKey ||
				event.shiftKey ||
				event.altKey
			) {
				return
			}

			if (event.target instanceof Element && event.target.closest('a[href]')) {
				sheet?.close()
			}
		}

		sheet.addEventListener('click', closeOnLink)
		sheet.addEventListener('close', closed)

		return () => {
			sheet.removeEventListener('click', closeOnLink)
			sheet.removeEventListener('close', closed)
		}
	})
</script>

<Button
	variant="ghost"
	icon
	class={['group/menu max-md:size-11 max-md:min-h-11 pointer-coarse:size-11', className]}
	aria-haspopup="dialog"
	aria-expanded={open}
	aria-label={messages['docs.openMenu']}
	onclick={() => {
		dialog?.showModal()
		open = true
	}}
>
	<!-- The app's sidebar button: two lines that fold into an X while the sheet is open. -->
	<svg
		xmlns="http://www.w3.org/2000/svg"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
		class="size-5"
	>
		<path
			d="M4 17 L20 17"
			class="origin-center transition-[translate,rotate] duration-normal ease-layout [transform-box:fill-box] group-aria-expanded/menu:-translate-y-[5px] group-aria-expanded/menu:-rotate-45 motion-reduce:transition-none"
		/>
		<path
			d="M4 7 L20 7"
			class="origin-center transition-[translate,rotate] duration-normal ease-layout [transform-box:fill-box] group-aria-expanded/menu:translate-y-[5px] group-aria-expanded/menu:rotate-45 motion-reduce:transition-none"
		/>
	</svg>
</Button>

<Dialog
	bind:ref={dialog}
	aria-labelledby="docs-sheet-title"
	class="m-0 mr-auto h-full max-h-none w-[min(320px,calc(100vw-3.5rem))] max-w-none -translate-x-6 opacity-0 transition-[translate,opacity,display,overlay] transition-discrete duration-slow ease-layout open:translate-x-0 open:opacity-100 motion-reduce:transition-none starting:open:-translate-x-6 starting:open:opacity-0"
>
	<DialogContent class="h-full gap-0 rounded-l-none rounded-r-[1.25rem] p-0">
		<div class="flex h-14 shrink-0 items-center justify-between gap-2 pr-2 pl-4">
			{@render brand?.()}
			<DialogTitle id="docs-sheet-title" class="sr-only">{title}</DialogTitle>
			<Button
				variant="ghost"
				icon
				class="pointer-coarse:size-11"
				aria-label={messages['docs.closeMenu']}
				onclick={() => dialog?.close()}
			>
				<XIcon aria-hidden="true" class="size-5" />
			</Button>
		</div>
		<div class="min-h-0 flex-1 overflow-y-auto px-2 pb-6" data-docs-scroll>
			{@render children()}
		</div>
	</DialogContent>
</Dialog>
