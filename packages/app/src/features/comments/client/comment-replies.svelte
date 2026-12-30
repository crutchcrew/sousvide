<script lang="ts">
	import { ChevronDownIcon, ChevronUpIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'

	import { compactCount, pluralText } from '#/lib/plural'

	import type { NativeComment } from '../shared/comments'
	import CommentItem from './comment-item.svelte'
	import CommentSkeleton from './comment-skeleton.svelte'
	import { getCommentsMessages } from './comments-messages'
	import type { CommentsState } from './comments.state'
	import InlineError from './inline-error.svelte'

	interface Props {
		list: CommentsState
		comment: NativeComment
		videoId: string
		channelName: string
	}

	const { list, comment, videoId, channelName }: Props = $props()

	const listId = $derived(`replies-${comment.id}`)

	const thread = $derived(list.threads[comment.id])

	const { replies } = getCommentsMessages()

	const count = $derived(pluralText(replies, compactCount(comment.replyCount, replies.locale)))

	const failed = $derived(thread?.status === 'error' || thread?.status === 'busy')
</script>

<!-- Hangs into the gutter so the label lines up with the body text. -->
<Button
	variant="ghost"
	class="-ml-4 text-body font-semibold"
	aria-expanded={thread?.open ?? false}
	aria-controls={listId}
	onclick={() => list.toggleReplies(comment.id)}
>
	{#if thread?.open}
		<ChevronUpIcon class="size-4" aria-hidden="true" />Hide replies
	{:else}
		<ChevronDownIcon class="size-4" aria-hidden="true" />{count}
	{/if}
</Button>
<ul
	id={listId}
	hidden={!thread?.open}
	aria-busy={thread?.status === 'loading'}
	class="mt-2 flex flex-col gap-4"
>
	{#each thread?.replies ?? [] as reply (reply.id)}
		<CommentItem comment={reply} {videoId} {channelName} reply />
	{/each}
	{#if thread?.status === 'loading'}
		<CommentSkeleton reply />
		<CommentSkeleton reply pattern={1} />
	{/if}
</ul>
{#if thread?.open}
	{#if failed}
		<InlineError
			message="Couldn’t load replies."
			wait={thread.retryAfter}
			onretry={() => list.retryReplies(comment.id)}
		/>
	{:else if thread.status === 'ready' && thread.continuation !== null}
		<Button
			variant="ghost"
			class="-ml-4 text-body font-semibold"
			onclick={() => list.loadMoreReplies(comment.id)}
		>
			Show more replies
		</Button>
	{/if}
{/if}
