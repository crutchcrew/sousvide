<!--
  The like / dislike group, a local rating (+1 / -1 / 0): like and dislike exclude each other, and
  pressing the active one clears it. Like shows YouTube's like count; dislike always renders and
  shows the Return YouTube Dislike count only when it is known. Signed-out visitors go to sign-in.
-->
<script lang="ts">
	import { ThumbsDownIcon, ThumbsUpIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { ButtonGroup } from '@sousvide/ui/button-group'

	import { announcePlaylistChange } from '#/lib/list-changes'
	import type { Rating } from '#/lib/rating'

	import { patchWatch } from '../watch-parts'

	let {
		videoId,
		initialRating,
		likeCount,
		dislikeCount,
		isAuthenticated,
		signInHref = '/signin',
	}: {
		videoId: string
		initialRating: Rating
		/** YouTube's public like count, already compact. Null hides the count. */
		likeCount?: string | null
		/** Compact dislike count from Return YouTube Dislike; null hides the count. */
		dislikeCount?: string | null
		isAuthenticated: boolean
		/** Where signed-out visitors go, normally the sign-in page returning to this one. */
		signInHref?: string
	} = $props()

	// svelte-ignore state_referenced_locally
	let rating = $state(initialRating)

	let pending = $state(false)

	async function rate(pressed: Rating) {
		if (pending) {
			return
		}

		pending = true
		const previous = rating
		const next = previous === pressed ? 0 : pressed
		rating = next

		/* The answer is the rating the server holds; a failed write puts the button back. */
		const result = await patchWatch(videoId, { rating: next })

		rating = result?.viewer.rating ?? previous

		if ((previous === 1) !== (rating === 1)) {
			announcePlaylistChange('LL')
		}

		pending = false
	}
</script>

<ButtonGroup aria-label="Rate">
	{#if isAuthenticated}
		<Button
			variant="secondary"
			onclick={() => rate(1)}
			disabled={pending}
			aria-pressed={rating === 1}
			aria-label="Like"
		>
			<ThumbsUpIcon
				aria-hidden="true"
				class="size-4.5"
				fill={rating === 1 ? 'currentColor' : 'none'}
				strokeWidth={rating === 1 ? 0.5 : undefined}
			/>
			{#if likeCount != null}<span>{likeCount}</span>{/if}
		</Button>
		<Button
			variant="secondary"
			onclick={() => rate(-1)}
			disabled={pending}
			aria-pressed={rating === -1}
			aria-label="Dislike"
			title={dislikeCount != null ? 'Dislikes: Return YouTube Dislike' : undefined}
		>
			<ThumbsDownIcon
				aria-hidden="true"
				class="size-4.5"
				fill={rating === -1 ? 'currentColor' : 'none'}
				strokeWidth={rating === -1 ? 0.5 : undefined}
			/>
			{#if dislikeCount != null}<span>{dislikeCount}</span>{/if}
		</Button>
	{:else}
		<!-- Below 640px the header has no room for the counts beside Sign In and Sign Up. -->
		<Button variant="secondary" href={signInHref} aria-label="Like">
			<ThumbsUpIcon aria-hidden="true" class="size-4.5" />
			{#if likeCount != null}
				<span class="max-sm:[[data-watch-bar]_&]:hidden">{likeCount}</span>
			{/if}
		</Button>
		<Button variant="secondary" href={signInHref} aria-label="Dislike">
			<ThumbsDownIcon aria-hidden="true" class="size-4.5" />
			{#if dislikeCount != null}
				<span class="max-sm:[[data-watch-bar]_&]:hidden">{dislikeCount}</span>
			{/if}
		</Button>
	{/if}
</ButtonGroup>
