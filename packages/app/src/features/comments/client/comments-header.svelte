<script lang="ts">
	import { ChevronUpIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { formatCompact } from '@sousvide/ui/format'
	import { Tab, Tabs } from '@sousvide/ui/tabs'

	import { exactText } from '#/lib/plural'

	import type { CommentSort } from './comments-api'
	import { getCommentsMessages } from './comments-messages'

	interface Props {
		/** The section heading, which takes focus when the card expands. */
		heading?: HTMLElement | undefined
		headingId: string
		count: number | null
		sort: CommentSort
		/** Whether the sort control shows at all: not for empty, turned-off and failed states. */
		sortable: boolean
		/** Until the first page has loaded the sort can't be changed. */
		sortBusy: boolean
		onsort: (sort: CommentSort) => void
		onhide: () => void
	}

	let {
		heading = $bindable(),
		headingId,
		count,
		sort,
		sortable,
		sortBusy,
		onsort,
		onhide,
	}: Props = $props()

	const { comments } = getCommentsMessages()

	const SORTS = [
		{ value: 'top', label: 'Top' },
		{ value: 'new', label: 'Newest' },
	] as const
</script>

<!-- 80 px of scroll margin clears the sticky header plus 16. -->
<header class="flex scroll-mt-20 flex-wrap items-center gap-4">
	<h2
		id={headingId}
		bind:this={heading}
		tabindex="-1"
		class="text-heading font-semibold outline-none"
	>
		Comments
		{#if count !== null}
			<span
				class="font-normal text-muted-foreground tabular-nums"
				title={exactText(comments, count)}
			>
				{formatCompact(count, comments.locale)}
			</span>
		{/if}
	</h2>
	{#if sortable}
		<Tabs label="Sort comments" variant="segmented" size="sm">
			{#each SORTS as option (option.value)}
				<Tab
					selected={sort === option.value}
					aria-disabled={sortBusy ? true : undefined}
					onclick={() => {
						if (!sortBusy) {
							onsort(option.value)
						}
					}}
				>
					{option.label}
				</Tab>
			{/each}
		</Tabs>
	{/if}
	<Button
		variant="ghost"
		icon
		class="ml-auto desktop:hidden"
		aria-label="Hide comments"
		onclick={onhide}
	>
		<ChevronUpIcon class="size-5" aria-hidden="true" />
	</Button>
</header>
