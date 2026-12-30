<script lang="ts">
	import { tick, untrack } from 'svelte'
	import { MediaQuery } from 'svelte/reactivity'

	import { inView } from '#/lib/in-view'
	import { exactText } from '#/lib/plural'

	import type { NativeCommentsSummary } from '../shared/comments'
	import CommentList from './comment-list.svelte'
	import type { CommentSort } from './comments-api'
	import CommentsCard from './comments-card.svelte'
	import CommentsHeader from './comments-header.svelte'
	import { messageStatus } from './comments-list'
	import CommentsMessage from './comments-message.svelte'
	import { setCommentsMessages, type CommentsMessages } from './comments-messages'
	import { CommentsState } from './comments.state'

	interface Props {
		videoId: string
		/** The video's channel, named by the pinned and hearted labels. */
		channelName: string
		/** Null until the backend has imported this video's comments. */
		summary: NativeCommentsSummary | null
		messages: CommentsMessages
	}

	const { videoId, channelName, summary, messages }: Props = $props()

	// The language never changes while the page is open.
	// svelte-ignore state_referenced_locally
	setCommentsMessages(messages)

	const id = $props.id()

	const headingId = `${id}-title`

	const sectionId = `${id}-section`

	// The video never changes for one island: another video remounts the page's islands.
	// svelte-ignore state_referenced_locally
	const list = new CommentsState({ videoId, summary })

	// Below 1000 px the section is a card that expands; the server renders both and CSS shows one.
	const desktop = new MediaQuery('min-width: 1000px', false)

	let expanded = $state(false)

	// The sort is locked until a first page has loaded, but stays open for the pages after it.
	let loadedOnce = $state(false)

	let announcement = $state('')

	let heading = $state<HTMLElement>()

	let card = $state<HTMLButtonElement>()

	let header = $state<HTMLElement>()

	// What replaces the list when there is no list to show.
	const message = $derived(messageStatus(list.status))

	const preview = $derived(summary?.preview ?? list.comments[0] ?? null)

	const repliesLoaded = $derived(
		Object.values(list.threads).reduce((total, thread) => total + (thread?.replies.length ?? 0), 0),
	)

	$effect(() => {
		if (list.status === 'ready') {
			loadedOnce = true
		}
	})

	// Plain on purpose: only the effect below reads it, and it must not re-run the effect.
	let repliesSeen = 0

	$effect(() => {
		if (repliesLoaded > repliesSeen) {
			announcement = 'Replies loaded'
		}

		repliesSeen = repliesLoaded
	})

	$effect(() => () => {
		list.dispose()
	})

	async function load() {
		await list.load()

		if (list.status === 'ready') {
			announcement = 'Comments loaded'
		}
	}

	async function more() {
		const before = list.comments.length

		await list.loadMore()

		const added = list.comments.length - before

		if (added > 0) {
			announcement = exactText(messages.loaded, added)
		}
	}

	async function sort(next: CommentSort) {
		// Keeps the reader at the header instead of in the middle of a list that is about to be swapped.
		if (header && header.getBoundingClientRect().top < 0) {
			header.scrollIntoView({
				block: 'start',
				behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
			})
		}

		await list.setSort(next)

		if (list.status === 'ready') {
			announcement = next === 'new' ? 'Sorted by newest' : 'Sorted by top'
		}
	}

	async function expand() {
		expanded = true

		await tick()
		heading?.focus()
		await load()
	}

	async function collapse() {
		expanded = false

		await tick()
		card?.focus()
	}
</script>

<!--
	Desktop loads once the section is within 100 px of the viewport: at 1440×900 it sits about 200 px
	below the fold, so a longer lead would load on nearly every view without a scroll (spec §1). Below
	that, a known teaser loads on expand and a missing one fills in the card as it scrolls into view.
-->
<div
	class="group"
	data-expanded={expanded}
	{@attach desktop.current
		? inView(load, { rootMargin: '0px 0px 100px 0px' })
		: summary === null
			? inView(load)
			: undefined}
>
	<div class="group-data-[expanded=true]:hidden desktop:hidden">
		<CommentsCard
			status={list.status}
			count={list.commentCount}
			{preview}
			{expanded}
			controls={sectionId}
			bind:button={card}
			onexpand={expand}
		/>
	</div>
	<section
		id={sectionId}
		aria-labelledby={headingId}
		class="group-data-[expanded=false]:max-desktop:hidden"
	>
		<div bind:this={header}>
			<CommentsHeader
				bind:heading
				{headingId}
				count={list.commentCount}
				sort={list.sort}
				sortable={message === null}
				sortBusy={!loadedOnce}
				onsort={sort}
				onhide={collapse}
			/>
		</div>
		{#if message}
			<CommentsMessage status={message} wait={list.retryAfter} onretry={() => list.retry()} />
		{:else}
			<CommentList {list} {videoId} {channelName} labelledby={headingId} onmore={more} />
		{/if}
		<div role="status" aria-live="polite" class="sr-only">{announcement}</div>
	</section>
</div>
