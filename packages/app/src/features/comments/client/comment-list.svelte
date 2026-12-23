<script lang="ts">
	import { inView } from '#/lib/in-view'

	import CommentItem from './comment-item.svelte'
	import CommentReplies from './comment-replies.svelte'
	import CommentSkeleton from './comment-skeleton.svelte'
	import type { CommentsState } from './comments.state'
	import InlineError from './inline-error.svelte'

	interface Props {
		list: CommentsState
		videoId: string
		channelName: string
		labelledby: string
		onmore: () => void
	}

	const { list, videoId, channelName, labelledby, onmore }: Props = $props()

	const firstLoad = $derived(list.status === 'idle' || list.status === 'loading')

	const hasMore = $derived(
		list.status === 'ready' && list.more === 'idle' && list.continuation !== null,
	)
</script>

<ul
	aria-labelledby={labelledby}
	aria-busy={firstLoad || list.more === 'loading'}
	class="mt-5 flex flex-col gap-5"
>
	{#each list.comments as comment (comment.id)}
		<CommentItem {comment} {videoId} {channelName}>
			{#if comment.replyCount > 0 && comment.repliesCursor !== null}
				<CommentReplies {list} {comment} {videoId} {channelName} />
			{/if}
		</CommentItem>
	{/each}
	{#if firstLoad}
		{#each [0, 1, 2, 3] as pattern (pattern)}
			<CommentSkeleton {pattern} />
		{/each}
	{:else if list.more === 'loading'}
		{#each [0, 1, 2] as pattern (pattern)}
			<CommentSkeleton {pattern} />
		{/each}
	{/if}
</ul>
{#if list.more === 'error' || list.more === 'busy'}
	<InlineError
		message="Couldn’t load more comments."
		wait={list.retryAfter}
		onretry={() => list.retry()}
	/>
{/if}
{#if hasMore}
	<!-- Recreated after every page, so a list that is still short of the viewport asks for the next one. -->
	{#key list.comments.length}
		<div aria-hidden="true" {@attach inView(onmore)}></div>
	{/key}
{/if}
