<script lang="ts">
	import { Skeleton } from '@sousvide/ui/skeleton'

	interface Props {
		/** A reply: a 32 px avatar at every width. */
		reply?: boolean
		/** Which of four line patterns to draw, so a run of skeletons doesn't look stamped. */
		pattern?: number
	}

	const { reply = false, pattern = 0 }: Props = $props()

	// Whole class names, because Tailwind can only find widths written out in full.
	const PATTERNS = [
		['w-[30%]', 'w-[90%]', 'w-[60%]'],
		['w-[24%]', 'w-[80%]', 'w-[45%]'],
		['w-[36%]', 'w-[95%]', 'w-[70%]'],
		['w-[28%]', 'w-[70%]'],
	]

	const lines = $derived(PATTERNS[pattern % PATTERNS.length] ?? [])
</script>

<li class="flex gap-3" aria-hidden="true">
	<Skeleton
		class={reply
			? 'size-8 shrink-0 rounded-full'
			: 'size-10 shrink-0 rounded-full max-tablet:size-8'}
	/>
	<div class="flex min-w-0 flex-1 flex-col gap-2 pt-1">
		{#each lines as width (width)}
			<Skeleton class="h-3 rounded-full {width}" />
		{/each}
	</div>
</li>
