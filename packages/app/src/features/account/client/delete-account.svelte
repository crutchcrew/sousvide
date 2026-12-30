<!--
	"Delete account…" and its confirmation dialog: password plus the username typed back. The form
	posts to the settings page, which deletes the account or renders this again with `error`. The
	buttons carry invoker commands, so the dialog also opens and closes with script off.
-->
<script lang="ts">
	import { Button } from '@sousvide/ui/button'
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogTitle,
	} from '@sousvide/ui/dialog'
	import { Input } from '@sousvide/ui/input'
	import { onMount, type ComponentProps } from 'svelte'

	interface Props {
		username: string
		/** Names the button that shows and hides the password, in the page's language. */
		passwordReveal: Pick<ComponentProps<typeof Input>, 'showLabel' | 'hideLabel'>
		/** Why the last post was refused; the dialog opens on it. */
		error?: string | null
		/** The username typed into the refused post. */
		typed?: string
	}

	let { username, passwordReveal, error = null, typed = '' }: Props = $props()

	let dialog = $state<HTMLDialogElement | null>(null)

	// svelte-ignore state_referenced_locally
	let confirmation = $state(typed)

	let deleting = $state(false)

	/* Until script runs nothing can enable the button again, so it only checks the name once it does. */
	let mounted = $state(false)

	const id = $props.id()

	onMount(() => {
		mounted = true

		// A refused post renders the dialog open in the page; make it modal, as the button would have.
		if (dialog?.open === true && !dialog.matches(':modal')) {
			dialog.close()
			dialog.showModal()
		}
	})
</script>

<svelte:window
	onpageshow={(event) => {
		if (event.persisted) {
			deleting = false
		}
	}}
/>

<Button
	variant="destructive"
	commandfor="{id}-dialog"
	command="show-modal"
	onclick={() => dialog?.showModal()}
>
	Delete account…
</Button>
<Dialog bind:ref={dialog} id="{id}-dialog" size="lg" open={error !== null}>
	<DialogContent>
		<form
			method="post"
			action="/account/security"
			data-astro-reload
			class="flex flex-col gap-4"
			onsubmit={() => (deleting = true)}
		>
			<input type="hidden" name="intent" value="delete" />
			<div class="flex flex-col gap-1">
				<DialogTitle>Delete account permanently?</DialogTitle>
				<DialogDescription>
					Your subscriptions, playlists, history and likes will be deleted.
				</DialogDescription>
			</div>
			<div class="flex flex-col gap-1.5">
				<label
					for="{id}-password"
					class="flex w-full items-baseline justify-between gap-2 text-label"
				>
					Password
					<span
						aria-hidden="true"
						class="inline-flex h-4.5 shrink-0 items-center rounded-full bg-muted px-1.75 text-field-required text-muted-foreground"
					>
						Required
					</span>
				</label>
				<Input
					id="{id}-password"
					name="password"
					type="password"
					{...passwordReveal}
					autocomplete="current-password"
					required
				/>
			</div>
			<div class="flex flex-col gap-1.5">
				<label
					for="{id}-username"
					class="flex w-full items-baseline justify-between gap-2 text-label"
				>
					<span>Type <strong class="font-bold">{username}</strong> to confirm</span>
					<span
						aria-hidden="true"
						class="inline-flex h-4.5 shrink-0 items-center rounded-full bg-muted px-1.75 text-field-required text-muted-foreground"
					>
						Required
					</span>
				</label>
				<Input
					id="{id}-username"
					name="username"
					autocomplete="off"
					required
					bind:value={confirmation}
				/>
			</div>
			{#if error}
				<p role="alert" class="text-body text-destructive">{error}</p>
			{/if}
			<DialogFooter class="mt-2">
				<Button
					variant="ghost"
					type="button"
					commandfor="{id}-dialog"
					command="close"
					onclick={() => dialog?.close()}
				>
					Cancel
				</Button>
				<Button
					variant="destructive"
					type="submit"
					disabled={mounted && (deleting || confirmation !== username)}
				>
					Delete permanently
				</Button>
			</DialogFooter>
		</form>
	</DialogContent>
</Dialog>
