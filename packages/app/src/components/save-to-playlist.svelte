<!--
  Saving a video to playlists: one component, so the list, the toggle and "New playlist" are one
  fetch sequence wherever a video can be saved. It has two presentations:

  - `dialog`, for a video card's menu: a dialog that lists every playlist with a checkbox and
    creates a new one inline. The checkboxes only mark: Save sends every change at once and closes;
    the corner ✕, Esc and the backdrop close without saving. It is open while `videoId` is set.
    What was saved is confirmed by a toast once the dialog has closed: its backdrop would cover one
    raised earlier.
  - `menu`, for the watch page: a split button. The left half toggles Watch later (the bookmark
    fills when the video is saved); the chevron opens the user's own playlists as checkbox items,
    plus "New playlist…", which asks for a name in a small dialog. Signed out, it is a single link
    to sign-in.
-->
<script lang="ts">
	import { BookmarkIcon, ChevronDownIcon, PlusIcon, XIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { ButtonGroup } from '@sousvide/ui/button-group'
	import { Checkbox } from '@sousvide/ui/checkbox'
	import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@sousvide/ui/dialog'
	import { Input } from '@sousvide/ui/input'
	import {
		Menu,
		MenuCheckboxItem,
		MenuContent,
		MenuItem,
		MenuSeparator,
		MenuTrigger,
	} from '@sousvide/ui/menu'
	import { toast } from '@sousvide/ui/toast'
	import { tick } from 'svelte'
	import { SvelteSet } from 'svelte/reactivity'

	import {
		createPlaylist,
		failedMessage,
		listPlaylists,
		saveAtOnce,
		savedMessage,
		saveMarks,
		saveToNewPlaylist,
		type PlaylistItem,
		type SaveChange,
		type SaveMessages,
	} from '#/lib/playlist-saves'

	let {
		presentation,
		videoId,
		messages,
		onClose,
		initialSaved = false,
		isAuthenticated = true,
		signInHref = '',
	}: {
		presentation: 'dialog' | 'menu'
		/** The video to save. The dialog is closed while it is null. */
		videoId: string | null
		/** Dialog: what it says about several playlists. */
		messages?: SaveMessages
		/** Dialog: called when it closes, so the owner can clear `videoId`. */
		onClose?: () => void
		/** Menu: whether the video is in Watch later when the page renders. */
		initialSaved?: boolean
		/** Menu: a signed-out viewer gets a link to sign-in instead. */
		isAuthenticated?: boolean
		signInHref?: string
	} = $props()

	// svelte-ignore state_referenced_locally
	let saved = $state(initialSaved)

	let savePending = $state(false)

	/* Menu: whether the playlists menu is open. */
	let open = $state(false)

	let playlists = $state<PlaylistItem[]>([])

	let loading = $state(false)

	let loadError = $state(false)

	const pending = new SvelteSet<string>()

	let dialog: HTMLDialogElement | null = $state(null)

	let newDialog: HTMLDialogElement | null = $state(null)

	/* The chevron: the new-playlist dialog hands focus back to it, since the menu item that opened it is gone. */
	let trigger: HTMLElement | null = null

	let newTitle = $state('')

	/* Dialog: whether the inline "New playlist" row is shown. */
	let showNew = $state(false)

	let creating = $state(false)

	/* Dialog: Save is sending the checkboxes. */
	let saving = $state(false)

	let saveError = $state<string | null>(null)

	/* Dialog: what its saves applied, for the toast once it has closed. */
	let applied: SaveChange[] = []

	/* The list is wanted while the dialog shows a video, or while the menu is open. */
	const listing = $derived(presentation === 'dialog' ? videoId !== null : open)

	/*
	 * The native modal <dialog> follows `videoId`. Esc, the close button and a backdrop click
	 * all close it natively, which fires `close` -> handleClose.
	 */
	$effect(() => {
		if (!dialog) {
			return
		}

		if (videoId !== null && !dialog.open) {
			dialog.showModal()
		} else if (videoId === null && dialog.open) {
			dialog.close()
		}
	})

	/* One request loads the playlists and which of them hold the video, each time the list opens. */
	$effect(() => {
		if (!listing || videoId === null) {
			return
		}

		let stale = false
		loading = true
		loadError = false
		listPlaylists(videoId)
			.then((all) => {
				if (stale) {
					return
				}

				playlists = all
				// The server knows better than the page's initial state.
				saved = playlists.some((p) => p.kind === 'watch_later' && p.checked)
				// Swap the rows in before moving focus, or it lands on the "Loading…" row as it leaves.
				loading = false

				// The menu opened from the keyboard, and focus waited on the panel: move it to the first row.
				const panel = document.activeElement

				if (panel?.getAttribute('role') === 'menu') {
					// oxlint-disable-next-line eslint/no-void
					void tick().then(() =>
						panel.querySelector<HTMLElement>('[role^="menuitem"]')?.focus({ preventScroll: true }),
					)
				}
			})
			.catch(() => {
				if (!stale) {
					loadError = true
				}
			})
			.finally(() => {
				if (!stale) {
					loading = false
				}
			})

		return () => {
			stale = true
		}
	})

	/* Sets the checkbox of a playlist, and the bookmark with it when the playlist is Watch later. */
	function setChecked(playlist: Pick<PlaylistItem, 'id' | 'kind'>, checked: boolean) {
		playlists = playlists.map((p) => (p.id === playlist.id ? { ...p, checked } : p))

		if (playlist.kind === 'watch_later') {
			saved = checked
		}
	}

	/* Adds the video to a playlist or takes it out: optimistic, rolled back when the request fails. */
	async function toggle(playlist: Pick<PlaylistItem, 'id' | 'kind' | 'title'>, checked: boolean) {
		if (videoId === null || pending.has(playlist.id)) {
			return
		}

		pending.add(playlist.id)
		setChecked(playlist, checked)

		const { ok, message } = await saveAtOnce(videoId, { playlist, add: checked })

		if (!ok) {
			setChecked(playlist, !checked)
		}

		toast({ message })
		pending.delete(playlist.id)
	}

	/* Dialog: confirms what was saved, or says what was not when it closed before the answer came. */
	function announce(error: string | null = null) {
		const message = error ?? (messages ? savedMessage(applied, messages) : null)

		applied = []

		if (message !== null) {
			toast({ message })
		}
	}

	/* Dialog: sends every changed checkbox at once. It closes when all of them are applied; otherwise it stays open with the choices and the error. */
	async function save() {
		if (videoId === null || saving || creating) {
			return
		}

		const rows = playlists

		saving = true
		saveError = null

		const { playlists: marked, failed, ...result } = await saveMarks(videoId, rows)
		const error = messages && failed.length > 0 ? failedMessage(failed, messages) : null

		saving = false
		applied = [...applied, ...result.applied]

		// The dialog closed (or was opened again) meanwhile, so its rows are other ones: only report.
		if (playlists !== rows) {
			announce(error)

			return
		}

		playlists = marked
		saveError = error

		if (error === null) {
			dialog?.close()
		}
	}

	/* The left half of the split button: Watch later, which the server knows as `WL`. */
	async function toggleWatchLater() {
		if (savePending) {
			return
		}

		savePending = true
		await toggle({ id: 'WL', kind: 'watch_later', title: 'Watch later' }, !saved)
		savePending = false
	}

	function cancelNew() {
		showNew = false
		newTitle = ''
	}

	/* Creates a playlist and saves the video to it. In the dialog the new playlist is only marked: Save adds the video. */
	async function create() {
		const title = newTitle.trim()

		if (videoId === null || !title || creating || saving) {
			return
		}

		const id = videoId
		creating = true

		try {
			const created = await createPlaylist(title)

			if ('error' in created) {
				toast({ message: created.error })

				return
			}

			// The playlist exists now: list it even when adding the video fails, and say that it did.
			const added = presentation === 'menu' ? await saveToNewPlaylist(id, created) : null

			// The dialog moved on to another video (or closed) meanwhile: don't touch its state.
			if (videoId !== id) {
				return
			}

			playlists = [...playlists, added?.playlist ?? { ...created, checked: true, contains: false }]

			if (added === null) {
				cancelNew()
			} else {
				newDialog?.close()
				toast({ message: added.message })
			}
		} catch {
			// The name stays in its field so it can be retried.
			toast({ message: 'Could not create the playlist. Check your connection and try again.' })
		} finally {
			creating = false
		}
	}

	function handleClose() {
		announce()
		playlists = []
		loadError = false
		saveError = null
		cancelNew()
		onClose?.()
	}
</script>

{#if presentation === 'dialog'}
	<Dialog bind:ref={dialog} onclose={handleClose} class="text-body">
		<DialogContent class="gap-4">
			<DialogTitle class="pr-10">Save video</DialogTitle>

			{#if loading}
				<div class="py-4 text-center text-body text-muted-foreground">Loading…</div>
			{:else if loadError}
				<div class="py-4 text-center text-body text-destructive">Couldn't load your playlists</div>
			{:else}
				<ul class="-mx-3 flex max-h-65 flex-col gap-1 overflow-y-auto">
					{#each playlists as p (p.id)}
						<li>
							<Checkbox
								class="flex h-10 rounded-xl px-3 hover:bg-muted"
								checked={p.checked}
								disabled={saving}
								onchange={(event) => setChecked(p, event.currentTarget.checked)}
							>
								<span class="truncate">{p.title}</span>
							</Checkbox>
						</li>
					{/each}
				</ul>
			{/if}

			{#if showNew}
				<div class="flex gap-2">
					<!-- svelte-ignore a11y_autofocus -->
					<Input
						type="text"
						class="flex-1"
						placeholder="Playlist name"
						aria-label="Playlist name"
						bind:value={newTitle}
						maxlength={150}
						onkeydown={(event) => {
							if (event.key === 'Enter') void create()
							if (event.key === 'Escape') cancelNew()
						}}
						autofocus
					/>
					<Button size="sm" onclick={create} disabled={!newTitle.trim() || creating || saving}>
						{creating ? '…' : 'Create'}
					</Button>
					<Button size="sm" variant="outline" onclick={cancelNew}>Cancel</Button>
				</div>
			{:else}
				<Button
					variant="ghost"
					size="sm"
					class="-ml-3 self-start text-muted-foreground"
					onclick={() => (showNew = true)}
				>
					<PlusIcon aria-hidden="true" />
					New playlist
				</Button>
			{/if}
			{#if saveError}
				<p role="alert" class="m-0 text-body text-destructive">{saveError}</p>
			{/if}
			<DialogFooter class="mt-2">
				<Button onclick={save} disabled={saving || creating || loading || loadError}>
					{saving ? 'Saving…' : 'Save'}
				</Button>
			</DialogFooter>
			<Button
				variant="ghost"
				size="sm"
				icon
				aria-label="Close"
				class="absolute top-4 right-4"
				onclick={() => dialog?.close()}
			>
				<XIcon />
			</Button>
		</DialogContent>
	</Dialog>
{:else if !isAuthenticated}
	<Button
		href={signInHref}
		aria-label="Save to Watch later"
		variant="secondary"
		class="max-desktop:px-3 max-tablet:h-8"
	>
		<BookmarkIcon aria-hidden="true" class="size-4.5" />
		<span class="max-desktop:hidden">Save</span>
	</Button>
{:else}
	<Menu bind:open>
		<ButtonGroup aria-label="Save">
			<Button
				variant="secondary"
				onclick={toggleWatchLater}
				disabled={savePending}
				aria-pressed={saved}
				aria-label={saved ? 'Saved to Watch later' : 'Save to Watch later'}
			>
				<BookmarkIcon aria-hidden="true" class="size-4.5" />
				<span class="max-desktop:hidden">{saved ? 'Saved' : 'Save'}</span>
			</Button>

			<MenuTrigger>
				{#snippet child({ props })}
					<Button
						variant="secondary"
						icon
						aria-label="Save to playlist"
						class="last:pr-3 [&_svg]:size-4"
						{...props}
						{@attach (element) => {
							trigger = element
						}}
					>
						<ChevronDownIcon aria-hidden="true" class="size-4.5" />
					</Button>
				{/snippet}
			</MenuTrigger>
		</ButtonGroup>
		<MenuContent align="end" label="Save to playlist" class="w-64">
			{#if loading}
				<!-- Alone while loading, so a keyboard opener doesn't land on "New playlist" first. -->
				<MenuItem disabled>Loading…</MenuItem>
			{:else}
				{#if loadError}
					<MenuItem disabled>Couldn't load your playlists</MenuItem>
				{:else}
					<!-- Watch later and Liked videos have their own buttons; the menu lists the user's own. -->
					{#each playlists.filter((p) => p.kind === null) as p (p.id)}
						<MenuCheckboxItem bind:checked={() => p.checked, (checked) => void toggle(p, checked)}>
							{p.title}
						</MenuCheckboxItem>
					{/each}
				{/if}
				<MenuSeparator />
				<MenuItem onSelect={() => newDialog?.showModal()}>
					<PlusIcon />
					New playlist…
				</MenuItem>
			{/if}
		</MenuContent>
	</Menu>
	<Dialog
		bind:ref={newDialog}
		onclose={() => {
			newTitle = ''
			trigger?.focus()
		}}
	>
		<DialogContent class="gap-4">
			<DialogTitle class="leading-6">New playlist</DialogTitle>
			<Input
				type="text"
				placeholder="Playlist name"
				aria-label="Playlist name"
				bind:value={newTitle}
				maxlength={150}
				onkeydown={(event) => {
					if (event.key === 'Enter') void create()
				}}
			/>
			<DialogFooter class="mt-0">
				<Button variant="secondary" onclick={() => newDialog?.close()}>Cancel</Button>
				<Button onclick={create} disabled={!newTitle.trim() || creating}>
					{creating ? 'Saving…' : 'Save to playlist'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>
{/if}
