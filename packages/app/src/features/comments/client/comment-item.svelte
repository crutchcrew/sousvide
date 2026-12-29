<script lang="ts">
	import { BadgeCheckIcon, HeartIcon, PinIcon, ThumbsUpIcon } from '@lucide/svelte'
	import { AvatarPreview } from '@sousvide/ui/avatar'
	import { formatCompact, formatDate } from '@sousvide/ui/format'
	import type { Snippet } from 'svelte'

	import { channelPath } from '#/lib/channel-path'
	import { exactText } from '#/lib/plural'
	import { localizeAge } from '#/lib/youtube-age'

	import type { NativeComment } from '../shared/comments'
	import CommentBody from './comment-body.svelte'
	import { getCommentsMessages } from './comments-messages'

	interface Props {
		comment: NativeComment
		videoId: string
		/** The video's channel, named by the pinned and hearted labels. */
		channelName: string
		/** A reply: 32 px avatar at every width. */
		reply?: boolean
		/** What follows the comment in its column: the replies of a top-level comment. */
		children?: Snippet
	}

	const { comment, videoId, channelName, reply = false, children }: Props = $props()

	const { author } = $derived(comment)

	const channelHref = $derived(channelPath({ id: author.channelId, handle: author.handle }))

	const authorLabel = $derived(author.handle ? `@${author.handle}` : author.name)

	const { likes } = getCommentsMessages()

	const { locale } = likes

	/* The date is an estimate made from "2 years ago", so it stays in UTC: no time zone makes it more exact. */
	const published = $derived(
		comment.published
			? formatDate(Date.parse(comment.published), locale, { dateStyle: 'long', timeZone: 'UTC' })
			: undefined,
	)
</script>

<li class="flex gap-3">
	<!-- The author link is the accessible target, so the avatar link is skipped by keyboards and screen readers. -->
	<a href={channelHref} tabindex="-1" aria-hidden="true" class="shrink-0 self-start">
		<AvatarPreview
			name={author.name}
			seed="{author.channelId}|{author.name}"
			src={author.avatarUrl}
			size={reply ? 'xs' : 'sm'}
			class={reply ? '' : 'max-tablet:size-8'}
		/>
	</a>
	<div class="min-w-0 flex-1">
		{#if comment.isPinned}
			<p class="mb-0.5 flex items-center gap-1 text-caption text-muted-foreground">
				<PinIcon class="size-3 shrink-0" aria-hidden="true" />Pinned by {channelName}
			</p>
		{/if}
		<div class="flex flex-wrap items-center gap-1 text-card-meta text-muted-foreground">
			<a
				href={channelHref}
				data-owner={comment.isChannelOwner ? '' : undefined}
				class="font-semibold text-foreground hover:text-muted-foreground data-owner:rounded-full data-owner:bg-hover data-owner:px-2 data-owner:py-px"
			>
				{authorLabel}
			</a>
			{#if author.isVerified}
				<span role="img" aria-label="Verified" class="inline-flex">
					<BadgeCheckIcon class="size-3.5" aria-hidden="true" />
				</span>
			{/if}
			{#if comment.isMember}
				<span
					class="inline-flex h-4.5 items-center rounded-full bg-muted px-1.5 text-[11px] leading-none font-semibold text-foreground"
				>
					Member
				</span>
			{/if}
			<span aria-hidden="true">·</span>
			<span>
				<time datetime={comment.published ?? undefined} title={published}>
					{localizeAge(comment.publishedText, locale)}
				</time>{comment.isEdited ? ' (edited)' : ''}
			</span>
		</div>
		<div class="mt-0.5">
			<CommentBody {comment} {videoId} />
		</div>
		{#if comment.likeCount > 0 || comment.isHearted}
			<div
				class="mt-1 flex min-h-6 items-center gap-3 text-caption text-muted-foreground tabular-nums"
			>
				{#if comment.likeCount > 0}
					<span
						role="img"
						aria-label={exactText(likes, comment.likeCount)}
						class="inline-flex items-center gap-1"
					>
						<ThumbsUpIcon class="size-3.5" aria-hidden="true" />{formatCompact(
							comment.likeCount,
							locale,
						)}
					</span>
				{/if}
				{#if comment.isHearted}
					<span role="img" aria-label="Hearted by {channelName}" class="inline-flex">
						<HeartIcon class="size-3.5 fill-current text-foreground" aria-hidden="true" />
					</span>
				{/if}
			</div>
		{/if}
		{@render children?.()}
	</div>
</li>
