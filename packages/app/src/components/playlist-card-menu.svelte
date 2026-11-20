<!--
  The "More options" menu of a playlist card, rendered in the card's `actions` slot (never inside
  the card's links). An own playlist offers Play, Shuffle, Share and Delete (after a confirm
  dialog); a YouTube playlist, such as one on a channel page, offers Save to my playlists and Share.
-->
<script lang="ts">
	import {
		EllipsisVerticalIcon,
		ListPlusIcon,
		PlayIcon,
		ShareIcon,
		ShuffleIcon,
	} from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogTitle,
	} from '@sousvide/ui/dialog'
	import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@sousvide/ui/menu'
	import { TrashIcon } from '@sousvide/ui/trash-icon'

	interface Props {
		playlistId: string
		title: string
		playlistHref: string
		/** The user's own playlist (it can be deleted) rather than a YouTube one (it can be copied). */
		own: boolean
		/** An own playlist the user made; built-in ones (Liked videos, Watch later) can't be deleted. */
		deletable?: boolean
		isAuthenticated: boolean
		/** Watch URL of the first video; own playlists only, and absent while the playlist is empty. */
		playHref?: string | null
	}

	const {
		playlistId,
		title,
		playlistHref,
		own,
		deletable = false,
		isAuthenticated,
		playHref,
	}: Props = $props()

	let open = $state(false)

	let root = $state<HTMLElement | null>(null)

	/* The card's sampled colour, so the rows hover in its tint. Kept while the menu fades out. */
	let tint = $state<string | null>(null)

	$effect(() => {
		if (open) {
			tint = root?.closest<HTMLElement>('[data-tint]')?.style.getPropertyValue('--tint') || null
		}
	})

	let shareLabel = $state<string | null>(null)

	let dialog = $state<HTMLDialogElement | null>(null)

	/* Save and Delete are form posts to the playlist's own page. */
	let copyForm = $state<HTMLFormElement | null>(null)

	const formAction = $derived(`/playlist?list=${encodeURIComponent(playlistId)}`)

	/* Where a delete returns to: the page the card is on. Read when the dialog opens, not on the server. */
	let returnTo = $state('/')

	/* The card's actions fade out when idle and a fading ancestor would hide the dialog. */
	function toBody(node: HTMLElement) {
		document.body.append(node)

		return () => node.remove()
	}

	async function share() {
		try {
			await navigator.clipboard.writeText(new URL(playlistHref, location.origin).href)
			shareLabel = 'Copied!'
			setTimeout(() => (shareLabel = null), 1500)
		} catch {
			// Clipboard blocked
		}
	}

	const shuffleHref = $derived(playHref ? `${playHref}&shuffle=1` : null)
</script>

<span bind:this={root} data-playlist-id={playlistId} class="contents">
	<Menu bind:open>
		<MenuTrigger>
			{#snippet child({ props })}
				<Button {...props} variant="ghost" size="sm" icon aria-label="More options">
					<EllipsisVerticalIcon class="size-4.5" strokeWidth={1.75} />
				</Button>
			{/snippet}
		</MenuTrigger>
		<MenuContent
			align="end"
			{tint}
			label="Playlist options"
			class="w-62 rounded-xl border-raised p-1.5 shadow-md ring-0 [&_[role=menuitem]]:h-9 [&_[role=menuitem]]:gap-3 [&_[role=menuitem]]:rounded-lg [&_[role=menuitem]]:px-2.5 [&_[role=menuitem]]:py-0 [&_[role=menuitem]]:focus:bg-menu-item-hover [&_[role=menuitem]]:active:bg-menu-item-pressed [&_[role=menuitem]_svg]:size-4.5 [&_[role=menuitem]_svg]:text-muted-foreground [&_[role=separator]]:mx-1 [&_[role=separator]]:my-1.5 [&_[role=separator]]:bg-border"
		>
			{#if own}
				<MenuItem href={playHref} disabled={!playHref}><PlayIcon />Play</MenuItem>
				<MenuItem href={shuffleHref} disabled={!shuffleHref}><ShuffleIcon />Shuffle</MenuItem>
			{:else}
				<MenuItem disabled={!isAuthenticated} onSelect={() => copyForm?.requestSubmit()}>
					<ListPlusIcon />Save to my playlists
				</MenuItem>
			{/if}
			<MenuItem keepOpen onSelect={share}><ShareIcon />{shareLabel ?? 'Share'}</MenuItem>
			{#if deletable}
				<MenuSeparator />
				<MenuItem
					variant="destructive"
					onSelect={() => {
						returnTo = location.pathname + location.search
						dialog?.showModal()
					}}
				>
					<TrashIcon />Delete playlist
				</MenuItem>
			{/if}
		</MenuContent>
	</Menu>
	{#if !own && isAuthenticated}
		<!-- The copy opens on its own page, so it needs no return address. -->
		<form bind:this={copyForm} method="post" action={formAction} hidden>
			<input type="hidden" name="intent" value="copy" />
		</form>
	{/if}
</span>
{#if deletable}
	<div {@attach toBody}>
		<Dialog bind:ref={dialog}>
			<DialogContent>
				<DialogTitle>Delete “{title}”?</DialogTitle>
				<DialogDescription>This cannot be undone.</DialogDescription>
				<DialogFooter>
					<Button variant="secondary" onclick={() => dialog?.close()}>Cancel</Button>
					<form method="post" action={formAction} class="contents">
						<input type="hidden" name="intent" value="delete" />
						<input type="hidden" name="next" value={returnTo} />
						<Button type="submit" variant="destructive">Delete</Button>
					</form>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	</div>
{/if}
