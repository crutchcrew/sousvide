<!--
  The watch page's queue: the playlist from `?list=` (with shuffle and loop) behind the videos added
  with "Add to queue" (kept in sessionStorage). It also owns autoplay: the control bar's switch (or, for a guest, the
  browser's saved choice) says whether it is on, live. When the video ends, a 5 s
  countdown card offers the next item and then navigates to its /watch URL: the next of the queue or
  the playlist whatever the switch says, and with the switch on and nothing next there, the top
  related video. The player itself is untouched; the `ended` event is read from the document in the
  capture phase.
-->
<script lang="ts">
	import { LoaderCircleIcon, RepeatIcon, ShuffleIcon, XIcon } from '@lucide/svelte'
	import { sleepTimer } from '@sousvide/player/ui/sleep-timer'
	import { Button } from '@sousvide/ui/button'
	import { formatDuration } from '@sousvide/ui/format'
	import { navigate } from 'astro:transitions/client'
	import { onMount } from 'svelte'

	import { nextItem, playOrder, queueWatchUrl, shuffleIds, type QueueItem } from '#/lib/queue'
	import {
		QUEUE_CHANGED,
		readAdhoc,
		readMode,
		writeAdhoc,
		writeMode,
		type QueueMode,
	} from '#/lib/queue-storage'

	import { markAdvance } from './advance'
	import { AUTOPLAY_CHANGED, readAutoplay } from './autoplay'

	interface Props {
		videoId: string
		/** The `?list=` playlist, if any. */
		list: string | null
		title: string | null
		items: QueueItem[]
		/**
		 * A signed-in viewer's saved Autoplay preference, the initial value; the control-bar switch
		 * changes it live. A playlist or queued videos play through regardless.
		 */
		autoplay: boolean
		/** What Autoplay plays when the queue and the playlist have nothing next (`relatedItem`). */
		related: QueueItem | null
		/** Guests keep Autoplay in the browser instead. */
		isAuthenticated: boolean
		/** Arrived from a playlist's Shuffle button. */
		shuffleOnStart: boolean
	}

	const { videoId, list, title, items, autoplay, related, isAuthenticated, shuffleOnStart }: Props =
		$props()

	// The prop is only the initial value; the switch changes it afterwards.
	// svelte-ignore state_referenced_locally
	let autoplayOn = $state(isAuthenticated && autoplay)

	const COUNTDOWN_SECONDS = 5

	let adhoc = $state<QueueItem[]>([])

	let mode = $state<QueueMode>({ shuffle: false, loop: false, list: null, order: null })

	/* Seconds left before the next video starts; null when no countdown runs. */
	let remaining = $state<number | null>(null)

	let timer: ReturnType<typeof setInterval> | null = null

	/* The sleep timer stopped the video, which hasn't played since. */
	let asleep = false

	const sequence = $derived(playOrder(items, mode.shuffle ? mode.order : null))

	// The related video is only Autoplay's: it never stands in while the queue or playlist goes on.
	const upNext = $derived(
		nextItem({ adhoc, sequence, currentId: videoId, loop: mode.loop }) ??
			(autoplayOn ? related : null),
	)

	const visible = $derived(items.length > 0 || adhoc.length > 0)

	const position = $derived(sequence.findIndex((item) => item.id === videoId) + 1)

	function save(next: QueueMode) {
		mode = next
		writeMode(next)
	}

	function toggleShuffle() {
		const shuffle = !mode.shuffle

		save({
			...mode,
			shuffle,
			list,
			order: shuffle
				? shuffleIds(
						items.map((item) => item.id),
						videoId,
					)
				: null,
		})
	}

	function go(item: QueueItem) {
		stopCountdown()
		sleepTimer.handOver()
		// A related video is not part of the playlist, so it opens outside it.
		navigate(queueWatchUrl(item.id, item === related ? null : list))
	}

	function stopCountdown() {
		if (timer !== null) {
			clearInterval(timer)
		}

		timer = null
		remaining = null
	}

	function startCountdown() {
		// One countdown at a time: a second `ended` must not leave the first one running.
		stopCountdown()

		if (!upNext) {
			return
		}

		remaining = COUNTDOWN_SECONDS
		timer = setInterval(() => {
			// In a throttled tab this may be the first to notice that the sleep timer has run out.
			sleepTimer.check()

			if (timer === null) {
				return
			}

			remaining = (remaining ?? 1) - 1

			if (remaining > 0) {
				return
			}

			/* What the card offers now: the switch, the queue or the loop may have changed meanwhile.
			 * Nothing plays once Autoplay was switched off with nothing next in the queue. */
			const target = upNext

			if (!target) {
				stopCountdown()

				return
			}

			// Nobody chose this start: its player caps Auto until the first input (quality-caps.ts).
			markAdvance(target.id)
			go(target)
		}, 1000)
	}

	/*
	 * The layout's `main` is the containing block of its fixed descendants (it is `transform-3d`), which
	 * put the card at the bottom of the page, out of sight. In the top layer it stays in the corner of
	 * the screen, over a fullscreen player too. The card sets its own visibility so viewers can cancel
	 * the countdown in focus view, where the rest of the watch content is hidden.
	 */
	function showOnTop(card: HTMLElement) {
		card.showPopover()
	}

	/* Replaying or seeking back cancels a countdown that is still running. */
	function onPlay(event: Event) {
		if (event.target instanceof HTMLVideoElement) {
			asleep = false
			stopCountdown()
		}
	}

	/* A stop on the video's last moment comes just before its end, which must not go on either. */
	function onSleep() {
		asleep = true
		stopCountdown()
	}

	// "End of video" picked during the countdown: the video it means has ended already.
	$effect(() => {
		if (remaining !== null && sleepTimer.choice === 'end') {
			// The timer holds its stop while a load is under way, which the countdown wouldn't wait for.
			stopCountdown()
			sleepTimer.videoEnded()
		}
	})

	function removeQueued(id: string) {
		writeAdhoc(adhoc.filter((item) => item.id !== id))
	}

	onMount(() => {
		const stored = readMode()

		/* A shuffle belongs to the playlist it was made for. */
		const sameList = stored.list === list

		mode = {
			...stored,
			list,
			shuffle: sameList && stored.shuffle,
			order: sameList ? stored.order : null,
		}

		if (shuffleOnStart && items.length > 0) {
			save({
				...mode,
				shuffle: true,
				order: shuffleIds(
					items.map((item) => item.id),
					videoId,
				),
			})

			const url = new URL(location.href)

			url.searchParams.delete('shuffle')
			history.replaceState(history.state, '', url)
		} else if (mode.shuffle && !mode.order) {
			save({
				...mode,
				order: shuffleIds(
					items.map((item) => item.id),
					videoId,
				),
			})
		}

		/* The video that is playing leaves the queue. */
		const queued = readAdhoc()

		if (queued.some((item) => item.id === videoId)) {
			writeAdhoc(queued.filter((item) => item.id !== videoId))
		}

		adhoc = readAdhoc()
		autoplayOn = isAuthenticated ? autoplayOn : readAutoplay()

		function sync() {
			adhoc = readAdhoc()
		}

		function onAutoplayChanged() {
			autoplayOn = readAutoplay()

			// Switched off with nothing next in the queue: the countdown ends, not just its card.
			if (!upNext) {
				stopCountdown()
			}
		}

		function onEnded(event: Event) {
			if (
				event.target instanceof HTMLVideoElement &&
				!asleep &&
				sleepTimer.choice !== 'end' &&
				(autoplayOn || items.length > 0 || adhoc.length > 0)
			) {
				startCountdown()
			}
		}

		const offStop = sleepTimer.onStop(onSleep)

		globalThis.addEventListener(QUEUE_CHANGED, sync)
		globalThis.addEventListener(AUTOPLAY_CHANGED, onAutoplayChanged)
		document.addEventListener('ended', onEnded, true)
		document.addEventListener('play', onPlay, true)

		return () => {
			offStop()
			globalThis.removeEventListener(QUEUE_CHANGED, sync)
			globalThis.removeEventListener(AUTOPLAY_CHANGED, onAutoplayChanged)
			document.removeEventListener('ended', onEnded, true)
			document.removeEventListener('play', onPlay, true)
			stopCountdown()
		}
	})
</script>

{#snippet row(item: QueueItem, current: boolean, removable: boolean)}
	<li class="flex items-center gap-1" data-current={current || undefined}>
		<a
			href={queueWatchUrl(item.id, list)}
			aria-current={current ? 'true' : undefined}
			class="flex min-w-0 flex-1 items-start gap-3 rounded-xl p-1.5 transition-colors duration-hover outline-none hover:bg-hover focus-visible:ring-3 focus-visible:ring-ring aria-current:bg-muted motion-reduce:transition-none"
		>
			<span
				class="relative aspect-video w-30 shrink-0 overflow-hidden rounded-lg bg-muted tablet:w-36"
			>
				<img
					src={`/img/${item.id}/mqdefault.jpg`}
					alt=""
					width="320"
					height="180"
					loading="lazy"
					class="size-full object-cover"
				/>
				{#if item.duration}
					<span class="absolute right-1.5 bottom-1.5">
						<span class="badge badge-pill badge-sm tabular-nums">
							{formatDuration(item.duration)}
						</span>
					</span>
				{/if}
			</span>
			<span class="flex min-w-0 flex-col gap-0.5 pt-0.5">
				<span class="line-clamp-2 text-body leading-[1.3] font-semibold">{item.title}</span>
				<span class="truncate text-caption text-muted-foreground">
					{current ? 'Now playing' : item.channel}
				</span>
			</span>
		</a>
		{#if removable}
			<Button
				variant="ghost"
				size="sm"
				icon
				aria-label={`Remove ${item.title} from the queue`}
				onclick={() => removeQueued(item.id)}
			>
				<XIcon aria-hidden="true" class="size-4.5" />
			</Button>
		{/if}
	</li>
{/snippet}

{#if visible}
	<section aria-label="Queue" class="mt-4 flex flex-col gap-2 rounded-2xl border bg-surface p-2">
		<header class="flex items-center justify-between gap-2 px-1.5 pt-1">
			<div class="flex min-w-0 flex-col">
				<h2 class="text-body-lg font-semibold">Queue</h2>
				<p class="truncate text-caption text-muted-foreground">
					{#if items.length > 0}
						{title}{position > 0 ? ` · ${position} of ${sequence.length}` : ''}
					{:else}
						{adhoc.length} queued
					{/if}
				</p>
			</div>
			{#if items.length > 0}
				<div class="flex shrink-0 items-center gap-1">
					<Button
						variant="ghost"
						size="sm"
						icon
						aria-label="Shuffle"
						aria-pressed={mode.shuffle}
						class="aria-pressed:bg-ghost-hover aria-pressed:text-accent"
						onclick={toggleShuffle}
					>
						<ShuffleIcon aria-hidden="true" class="size-4.5" />
					</Button>
					<Button
						variant="ghost"
						size="sm"
						icon
						aria-label="Loop playlist"
						aria-pressed={mode.loop}
						class="aria-pressed:bg-ghost-hover aria-pressed:text-accent"
						onclick={() => save({ ...mode, loop: !mode.loop })}
					>
						<RepeatIcon aria-hidden="true" class="size-4.5" />
					</Button>
				</div>
			{/if}
		</header>
		<div class="max-h-96 overflow-y-auto">
			{#if adhoc.length > 0}
				<h3
					class="px-1.5 pt-1 pb-1 text-caption font-semibold tracking-[0.05em] text-muted-foreground uppercase"
				>
					Next in queue
				</h3>
				<ul class="flex flex-col">
					{#each adhoc as item (item.id)}
						{@render row(item, false, true)}
					{/each}
				</ul>
			{/if}
			{#if items.length > 0}
				{#if adhoc.length > 0}
					<h3
						class="px-1.5 pt-2 pb-1 text-caption font-semibold tracking-[0.05em] text-muted-foreground uppercase"
					>
						From {title}
					</h3>
				{/if}
				<ul class="flex flex-col">
					{#each sequence as item (item.id)}
						{@render row(item, item.id === videoId, false)}
					{/each}
				</ul>
			{/if}
		</div>
	</section>
{/if}

{#if remaining !== null && upNext}
	<aside
		popover="manual"
		aria-label="Up next"
		{@attach showOnTop}
		class="visible fixed top-auto right-4 bottom-4 left-auto z-50 m-0 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-3 overflow-hidden rounded-2xl border bg-surface-raised p-3 text-foreground shadow-md"
	>
		<div class="flex items-start gap-3">
			<img
				src={`/img/${upNext.id}/mqdefault.jpg`}
				alt=""
				width="320"
				height="180"
				class="aspect-video w-28 shrink-0 rounded-lg object-cover"
			/>
			<div class="flex min-w-0 flex-col gap-0.5">
				<p class="text-caption font-semibold tracking-[0.05em] text-muted-foreground uppercase">
					Up next
				</p>
				<p class="line-clamp-2 text-body leading-[1.3] font-semibold" title={upNext.originalTitle}>
					{upNext.title}
				</p>
				<p class="truncate text-caption text-muted-foreground">{upNext.channel}</p>
			</div>
		</div>
		<div class="flex items-center gap-2">
			<p role="status" class="flex flex-1 items-center gap-1.5 text-body text-muted-foreground">
				<LoaderCircleIcon class="size-4 animate-spin motion-reduce:hidden" aria-hidden="true" />
				Playing in {remaining}
			</p>
			<Button variant="ghost" size="sm" onclick={stopCountdown}>Cancel</Button>
			<Button size="sm" onclick={() => upNext && go(upNext)}>Play now</Button>
		</div>
		<span
			aria-hidden="true"
			class="absolute inset-x-0 bottom-0 h-0.5 origin-left scale-x-(--progress) bg-accent transition-transform duration-1000 ease-linear motion-reduce:hidden"
			style:--progress={remaining / COUNTDOWN_SECONDS}
		></span>
	</aside>
{/if}
