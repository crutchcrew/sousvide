<script lang="ts">
	import { onMount } from 'svelte'
	import * as v from 'valibot'

	import { toast, toasts } from './toast-state.svelte'
	import Toast from './toast.svelte'

	/* What a page script may put in a `toast` DOM event's `detail`. */
	const toastDetail = v.object({ message: v.string() })

	/* One per layout. Bridges the `toast` DOM event for page scripts (see toast-state). */
	function onToast(event: Event) {
		const detail = event instanceof CustomEvent ? v.safeParse(toastDetail, event.detail) : null

		if (detail?.success === true) {
			toast({ message: detail.output.message })
		}
	}

	onMount(() => {
		document.addEventListener('toast', onToast)

		return () => document.removeEventListener('toast', onToast)
	})
</script>

<!-- The live region is the container, present before any toast: a region inserted together with its text is often not announced. -->
<div
	data-slot="toaster"
	role="status"
	aria-live="polite"
	aria-atomic="false"
	class="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-2 px-gutter"
>
	{#each toasts.items as item (item.id)}
		<Toast
			{item}
			onDismiss={() => toasts.dismiss(item.id)}
			onPause={() => toasts.pause(item.id)}
			onResume={() => toasts.resume(item.id)}
		/>
	{/each}
</div>
