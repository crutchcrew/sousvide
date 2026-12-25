<!--
  The buttons beside the subscriptions page's group links: "New group", and for the group on screen
  "Edit group", whose dialog renames it, picks its channels and leads to deleting it. A change opens
  the page of the group it was made to, since the server filters the feed.
-->
<script lang="ts">
	import { PencilIcon, PlusIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Checkbox } from '@sousvide/ui/checkbox'
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogTitle,
	} from '@sousvide/ui/dialog'
	import { Input } from '@sousvide/ui/input'

	import { subscriptionsHref, type SubscriptionsTab } from '#/features/feed/tabs'

	import {
		deleteGroup,
		loadGroupChannels,
		saveGroup,
		type GroupChannel,
		type GroupHead,
	} from './subscription-groups'

	interface Props {
		/** The group on screen; null for All and Ungrouped. */
		group: GroupHead | null
		tab: SubscriptionsTab
	}

	const { group, tab }: Props = $props()

	let editDialog: HTMLDialogElement | null = $state(null)

	let deleteDialog: HTMLDialogElement | null = $state(null)

	/* What the edit dialog is for: a group, or null for a new one. */
	let editing = $state<GroupHead | null>(null)

	let name = $state('')

	/* Null while they load. */
	let channels = $state<GroupChannel[] | null>(null)

	let loadError = $state(false)

	let busy = $state(false)

	let error = $state<string | null>(null)

	/* Counts the openings, so an answer to an earlier one is dropped. */
	let opened = 0

	async function edit(target: GroupHead | null) {
		opened += 1
		const opening = opened

		editing = target
		name = target?.name ?? ''
		channels = null
		loadError = false
		error = null
		editDialog?.showModal()

		try {
			const loaded = await loadGroupChannels(target?.id ?? null)

			if (opening === opened) {
				channels = loaded
			}
		} catch {
			if (opening === opened) {
				loadError = true
			}
		}
	}

	async function save(event: SubmitEvent) {
		event.preventDefault()

		if (busy || channels === null) {
			return
		}

		busy = true
		error = null

		const result = await saveGroup(editing, name.trim(), channels)

		if ('error' in result) {
			;({ error } = result)
			busy = false
		} else {
			location.assign(subscriptionsHref(tab, result.id))
		}
	}

	function confirmDelete() {
		error = null
		editDialog?.close()
		deleteDialog?.showModal()
	}

	async function remove() {
		if (group === null || busy) {
			return
		}

		busy = true
		error = await deleteGroup(group.id)

		if (error === null) {
			location.assign(subscriptionsHref(tab, null))
		} else {
			busy = false
		}
	}
</script>

<!-- Back can restore the page as it was left, with the dialog of a finished save still locked. -->
<svelte:window
	onpageshow={(event) => {
		if (event.persisted) {
			busy = false
		}
	}}
/>

{#if group}
	<Button variant="ghost" size="sm" onclick={() => edit(group)}>
		<PencilIcon class="size-4" aria-hidden="true" />
		Edit group
	</Button>
{/if}
<Button variant="ghost" size="sm" onclick={() => edit(null)}>
	<PlusIcon class="size-4" aria-hidden="true" />
	New group
</Button>

<!-- Neither dialog closes while its request runs: the answer belongs to it, and may leave the page. -->
<Dialog bind:ref={editDialog} closedby={busy ? 'none' : 'any'}>
	<DialogContent>
		<form class="flex flex-col gap-4" onsubmit={save}>
			<DialogTitle>{editing ? 'Edit group' : 'New group'}</DialogTitle>
			<Input
				type="text"
				placeholder="Group name"
				aria-label="Group name"
				bind:value={name}
				maxlength={100}
				required
			/>
			{#if loadError}
				<p role="alert" class="m-0 text-body text-destructive">Couldn't load your channels</p>
			{:else if channels === null}
				<p class="m-0 text-body text-muted-foreground">Loading…</p>
			{:else}
				<ul aria-label="Channels" class="-mx-3 flex max-h-65 flex-col gap-1 overflow-y-auto">
					{#each channels as channel (channel.id)}
						<li>
							<Checkbox
								class="flex h-10 rounded-xl px-3 hover:bg-muted"
								bind:checked={channel.checked}
								disabled={busy}
							>
								<span class="truncate">
									{channel.name}
									{#if channel.handle}
										<span class="font-normal text-muted-foreground">@{channel.handle}</span>
									{/if}
								</span>
							</Checkbox>
						</li>
					{/each}
				</ul>
			{/if}
			{#if error}
				<p role="alert" class="m-0 text-body text-destructive">{error}</p>
			{/if}
			<DialogFooter class="mt-0">
				{#if editing}
					<Button
						type="button"
						variant="ghost"
						class="mr-auto text-destructive"
						disabled={busy}
						onclick={confirmDelete}
					>
						Delete group
					</Button>
				{/if}
				<Button
					type="button"
					variant="secondary"
					disabled={busy}
					onclick={() => editDialog?.close()}
				>
					Cancel
				</Button>
				<Button type="submit" disabled={busy || channels === null || !name.trim()}>
					{busy ? 'Saving…' : 'Save'}
				</Button>
			</DialogFooter>
		</form>
	</DialogContent>
</Dialog>

{#if group}
	<Dialog bind:ref={deleteDialog} closedby={busy ? 'none' : 'any'}>
		<DialogContent>
			<DialogTitle>Delete “{group.name}”?</DialogTitle>
			<DialogDescription>You stay subscribed to its channels.</DialogDescription>
			{#if error}
				<p role="alert" class="m-0 text-body text-destructive">{error}</p>
			{/if}
			<DialogFooter>
				<Button variant="secondary" disabled={busy} onclick={() => deleteDialog?.close()}>
					Cancel
				</Button>
				<Button variant="destructive" disabled={busy} onclick={remove}>
					{busy ? 'Deleting…' : 'Delete'}
				</Button>
			</DialogFooter>
		</DialogContent>
	</Dialog>
{/if}
