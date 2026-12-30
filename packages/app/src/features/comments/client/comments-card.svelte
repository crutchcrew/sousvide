<script lang="ts">
	import { ChevronDownIcon } from '@lucide/svelte'
	import { AvatarPreview } from '@sousvide/ui/avatar'
	import { formatCompact } from '@sousvide/ui/format'
	import { Skeleton } from '@sousvide/ui/skeleton'

	import { exactText } from '#/lib/plural'

	import type { NativeComment } from '../shared/comments'
	import { getCommentsMessages } from './comments-messages'

	interface Props {
		/** `idle` and `loading` both mean the first page is still to come. */
		status: 'idle' | 'loading' | 'ready' | 'empty' | 'disabled' | 'error' | 'busy'
		count: number | null
		preview: NativeComment | null
		expanded: boolean
		button?: HTMLButtonElement | undefined
		controls: string
		onexpand: () => void
	}

	let {
		status,
		count,
		preview,
		expanded,
		button = $bindable(),
		controls,
		onexpand,
	}: Props = $props()

	const { comments } = getCommentsMessages()

	const waiting = $derived((status === 'idle' || status === 'loading') && preview === null)
</script>

{#if status === 'disabled'}
	<div aria-disabled="true" class="rounded-2xl bg-muted p-3 text-body text-muted-foreground">
		Comments are turned off
	</div>
{:else if status === 'empty'}
	<div class="rounded-2xl bg-muted p-3 text-body">
		<span class="font-semibold">Comments</span>
		<span class="text-muted-foreground tabular-nums">0</span>
		<span class="text-muted-foreground">· No comments yet</span>
	</div>
{:else}
	<button
		bind:this={button}
		type="button"
		aria-expanded={expanded}
		aria-controls={controls}
		class="block w-full cursor-pointer rounded-2xl bg-muted p-3 text-left text-body text-foreground hover:bg-hover focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none"
		onclick={onexpand}
	>
		<span class="flex items-center gap-1 font-semibold">
			Comments
			{#if count !== null}
				<span class="text-muted-foreground tabular-nums" title={exactText(comments, count)}>
					{formatCompact(count, comments.locale)}
				</span>
			{/if}
			<ChevronDownIcon class="ml-auto size-5 text-muted-foreground" aria-hidden="true" />
		</span>
		{#if preview}
			<span class="mt-2 flex items-center gap-2">
				<AvatarPreview
					name={preview.author.name}
					seed="{preview.author.channelId}|{preview.author.name}"
					src={preview.author.avatarUrl}
					size="xs"
				/>
				<span class="line-clamp-2 min-w-0 flex-1">{preview.text}</span>
			</span>
		{:else if waiting}
			<Skeleton class="mt-2 h-3 w-1/2 rounded-full bg-hover" />
		{/if}
	</button>
{/if}
