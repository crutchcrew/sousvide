<!--
  Shared video-card overflow menu.

  One island per page. Each video card renders a plain
  `<button data-menu-btn data-video-id data-channel-id data-watch-url>`; this island listens for
  clicks on those buttons and opens the menu anchored to the clicked one.

  "Mark as watched" sends PATCH /api/watch/<id> with `watched` and toasts the result.

  "Save to Watch later" toasts "Saved to Watch later" with Undo for 10 s, "Already in Watch later"
  for a video saved earlier (Undo would remove that older save), or the failure.

  Unavailable actions remain visible but disabled: they need a signed-in user, or for "Add to queue" a
  video that can be watched.

  "Not interested" / "Don't recommend channel" (/api/feed/feedback) and "Hide" / "Hide channel"
  (/api/hidden) hide the card and show an undo toast for 10 s, through `markWithUndo`, which the
  watch page's "More actions" menu shares. Undo takes the mark back and restores the card.
-->
<script lang="ts">
	import {
		BanIcon,
		BookmarkIcon,
		CircleCheckIcon,
		EyeOffIcon,
		GalleryVerticalEndIcon,
		ListEndIcon,
		ShareIcon,
		UserXIcon,
		XIcon,
	} from '@lucide/svelte'
	import { Menu, MenuContent, MenuItem, MenuSeparator } from '@sousvide/ui/menu'
	import { toast } from '@sousvide/ui/toast'
	import { onMount } from 'svelte'
	import { SvelteSet } from 'svelte/reactivity'

	import { markWithUndo, type MarkKind, type MarkList } from '#/lib/feed-marks'
	import { announcePlaylistChange } from '#/lib/list-changes'
	import { removeFromWatchLater, saveToWatchLater, type SaveMessages } from '#/lib/playlist-saves'
	import { addToQueue } from '#/lib/queue-storage'

	import SaveToPlaylist from './save-to-playlist.svelte'

	interface Target {
		videoId: string
		channelId: string
		watchUrl: string
		title: string
		channelName: string
		/** Seconds; null for live streams. */
		duration: number | null
		/** Whether the queue takes the video (`isQueueable`). */
		queueable: boolean
		trigger: HTMLElement
	}

	let {
		isAuthenticated,
		saveMessages,
	}: {
		isAuthenticated: boolean
		/** What the Save video dialog says about several playlists. */
		saveMessages: SaveMessages
	} = $props()

	let open = $state(false)

	let target = $state.raw<Target | null>(null)

	let shareLabel = $state<string | null>(null)

	/* The tapped card's sampled colour, so the rows hover in its tint. */
	let tint = $state<string | null>(null)

	let saveVideoId = $state<string | null>(null)

	$effect(() => {
		const trigger = target?.trigger
		trigger?.setAttribute('aria-expanded', `${open}`)
		const card = trigger?.closest<HTMLElement>('[data-slot="video-card"]')
		card?.toggleAttribute('data-open', open)

		return () => {
			trigger?.setAttribute('aria-expanded', 'false')
			delete card?.dataset.open
		}
	})

	onMount(() => {
		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function onClick(event: MouseEvent) {
			const button =
				event.target instanceof Element
					? event.target.closest<HTMLElement>('[data-menu-btn]')
					: null

			if (!button) {
				return
			}

			// A click on the open menu's own anchor toggles it; any other card's button (re)opens it
			// there: the press that closed the menu doesn't swallow its click.
			event.preventDefault()
			event.stopPropagation()

			if (open && target?.trigger === button) {
				open = false

				return
			}

			target = {
				videoId: button.dataset.videoId ?? '',
				channelId: button.dataset.channelId ?? '',
				watchUrl: button.dataset.watchUrl ?? '',
				title: button.dataset.title ?? '',
				channelName: button.dataset.channelName ?? '',
				duration: button.dataset.duration ? Number(button.dataset.duration) : null,
				queueable: button.dataset.queueable !== undefined,
				trigger: button,
			}
			shareLabel = null
			tint = button.closest<HTMLElement>('[data-tint]')?.style.getPropertyValue('--tint') || null
			open = true
		}

		document.addEventListener('click', onClick)

		const initial = document.querySelector<HTMLElement>('[data-menu-btn][data-menu-open]')

		if (initial) {
			initial.click()
		}

		return () => {
			document.removeEventListener('click', onClick)
		}
	})

	const watchLaterPending = new SvelteSet<string>()

	async function watchLater(videoId: string) {
		if (watchLaterPending.has(videoId)) {
			return
		}

		watchLaterPending.add(videoId)

		const outcome = await saveToWatchLater(videoId)

		watchLaterPending.delete(videoId)

		if (outcome === 'saved') {
			toast({
				message: 'Saved to Watch later',
				duration: 10_000,
				// A failed Undo keeps the toast, so it can be retried.
				action: { label: 'Undo', onclick: () => removeFromWatchLater(videoId) },
			})
		} else {
			toast({
				message:
					outcome === 'already'
						? 'Already in Watch later'
						: "Couldn't save to Watch later. Try again.",
			})
		}
	}

	const markWatchedPending = new SvelteSet<string>()

	async function markWatched(videoId: string) {
		if (markWatchedPending.has(videoId)) {
			return
		}

		markWatchedPending.add(videoId)

		try {
			const res = await fetch(`/api/watch/${videoId}`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ watched: true }),
			})

			if (!res.ok) {
				return
			}

			// SAFETY: our own route answers `skipped`, the fields a preference kept from being written.
			const { skipped } = (await res.json()) as { skipped: string[] }

			if (!skipped.includes('watched')) {
				announcePlaylistChange('HL', videoId)
			}

			toast({
				message: skipped.includes('watched')
					? 'Turn on watch history to mark videos as watched'
					: 'Marked as watched',
			})
		} catch {
			// Ignore
		} finally {
			markWatchedPending.delete(videoId)
		}
	}

	function queue(current: Target) {
		const added = addToQueue({
			id: current.videoId,
			title: current.title,
			channel: current.channelName,
			duration: current.duration,
		})

		toast({ message: added ? 'Added to queue' : 'Already in your queue' })
	}

	async function share(current: Target, youtube: boolean) {
		const url = youtube
			? `https://www.youtube.com/watch?v=${current.videoId}`
			: new URL(current.watchUrl, location.origin).href

		try {
			await navigator.clipboard.writeText(url)
			shareLabel = 'Copied!'
			setTimeout(() => (shareLabel = null), 1500)
		} catch {
			// Clipboard blocked
		}
	}

	/** Send feedback or hide, remove the card, show the undo toast. */
	async function mark(current: Target, list: MarkList, kind: MarkKind) {
		const id = kind === 'video' ? current.videoId : current.channelId

		if (!id) {
			return
		}

		await markWithUndo(
			{ list, kind, id },
			current.trigger.closest<HTMLElement>('article, [data-card]'),
		)
	}
</script>

<Menu bind:open>
	<MenuContent
		anchor={target?.trigger}
		{tint}
		align="end"
		label="Video options"
		class="w-62 rounded-xl border-raised p-1.5 shadow-md ring-0 [&_[role=menuitem]]:h-9 [&_[role=menuitem]]:gap-3 [&_[role=menuitem]]:rounded-lg [&_[role=menuitem]]:px-2.5 [&_[role=menuitem]]:py-0 [&_[role=menuitem]]:focus:bg-menu-item-hover [&_[role=menuitem]]:active:bg-menu-item-pressed [&_[role=menuitem]_svg]:size-4.5 [&_[role=menuitem]_svg]:text-muted-foreground [&_[role=separator]]:mx-1 [&_[role=separator]]:my-1.5 [&_[role=separator]]:bg-border"
	>
		{#if target}
			{const current = $derived(target)}
			<MenuItem disabled={!isAuthenticated} onSelect={() => watchLater(current.videoId)}>
				<BookmarkIcon />Save to Watch later
			</MenuItem>
			<MenuItem disabled={!current.queueable} onSelect={() => queue(current)}>
				<ListEndIcon />Add to queue
			</MenuItem>
			<MenuItem disabled={!isAuthenticated} onSelect={() => (saveVideoId = current.videoId)}>
				<GalleryVerticalEndIcon class="-scale-y-100" />Save to playlist…
			</MenuItem>
			<MenuItem disabled={!isAuthenticated} onSelect={() => markWatched(current.videoId)}>
				<CircleCheckIcon />Mark as watched
			</MenuItem>
			<MenuItem keepOpen onSelect={() => share(current, false)}>
				<ShareIcon />{shareLabel ?? 'Share'}
			</MenuItem>
			<MenuSeparator />
			<MenuItem disabled={!isAuthenticated} onSelect={() => mark(current, 'hidden', 'video')}>
				<EyeOffIcon />Hide
			</MenuItem>
			<MenuItem
				disabled={!isAuthenticated || !current.channelId}
				onSelect={() => mark(current, 'hidden', 'channel')}
			>
				<UserXIcon />Hide channel
			</MenuItem>
			<MenuSeparator />
			<MenuItem disabled={!isAuthenticated} onSelect={() => mark(current, 'feedback', 'video')}>
				<BanIcon />Not interested
			</MenuItem>
			<MenuItem
				disabled={!isAuthenticated || !current.channelId}
				onSelect={() => mark(current, 'feedback', 'channel')}
			>
				<XIcon />Don't recommend channel
			</MenuItem>
		{/if}
	</MenuContent>
</Menu>
<SaveToPlaylist
	presentation="dialog"
	videoId={saveVideoId}
	messages={saveMessages}
	onClose={() => (saveVideoId = null)}
/>
