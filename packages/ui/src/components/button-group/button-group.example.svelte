<script lang="ts">
	import { ThumbsDownIcon, ThumbsUpIcon } from '@lucide/svelte'

	import { Button, type ButtonOwnProps } from '../button'
	import ButtonGroup from './button-group.svelte'

	interface Props {
		variant: ButtonOwnProps['variant']
		likes?: number | undefined
		dislikes?: number | undefined
	}

	let { variant, likes, dislikes }: Props = $props()

	/* Like and dislike exclude each other, as on a video page. */
	let rating = $state<'like' | 'dislike' | undefined>()

	const compact = new Intl.NumberFormat('en', { notation: 'compact' })

	/* A pressed side counts the viewer's own vote. */
	function count(base: number | undefined, pressed: boolean) {
		return base === undefined ? undefined : compact.format(base + (pressed ? 1 : 0))
	}

	const liked = $derived(rating === 'like')

	const disliked = $derived(rating === 'dislike')

	const likeCount = $derived(count(likes, liked))

	const dislikeCount = $derived(count(dislikes, disliked))

	function toggle(side: 'like' | 'dislike') {
		rating = rating === side ? undefined : side
	}
</script>

<ButtonGroup aria-label="Rating">
	<Button
		{variant}
		aria-label={likeCount ? `Like, ${likeCount}` : 'Like'}
		aria-pressed={liked}
		onclick={() => toggle('like')}
	>
		<ThumbsUpIcon
			class="size-4.5"
			fill={liked ? 'currentColor' : 'none'}
			strokeWidth={liked ? 0.5 : undefined}
			aria-hidden="true"
		/>
		{likeCount}
	</Button>
	<Button
		{variant}
		aria-label={dislikeCount ? `Dislike, ${dislikeCount}` : 'Dislike'}
		aria-pressed={disliked}
		onclick={() => toggle('dislike')}
	>
		<ThumbsDownIcon
			class="size-4.5"
			fill={disliked ? 'currentColor' : 'none'}
			strokeWidth={disliked ? 0.5 : undefined}
			aria-hidden="true"
		/>
		{dislikeCount}
	</Button>
</ButtonGroup>
