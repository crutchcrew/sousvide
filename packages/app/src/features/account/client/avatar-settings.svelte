<!-- Avatar section of the settings page. The current avatar is rendered by Astro and passed in as
     the slot. Its three forms post to the page with the `avatar` and `avatar-remove` intents, so they
     work with script off; the page loads again, and the header and this preview update together. -->
<script lang="ts">
	import { Button } from '@sousvide/ui/button'
	import { FileUpload } from '@sousvide/ui/file-upload'
	import { Input } from '@sousvide/ui/input'
	import { onMount, type ComponentProps, type Snippet } from 'svelte'
	import * as v from 'valibot'

	import { EMAIL_HELPER } from '#/lib/email'

	interface Props {
		/** Where the current avatar came from; null when the user has none. */
		source: 'upload' | 'gravatar' | null
		hasStoredEmail: boolean
		/**
		 * Registration started a Gravatar import for the stored email that may not have landed yet:
		 * re-check once or twice shortly after load and reload when it has.
		 */
		pendingGravatar?: boolean
		/** Why the last post of one of these forms was refused. */
		error?: string | null
		/** The drop zone's text and the language of its file sizes. */
		upload: Pick<ComponentProps<typeof FileUpload>, 'title' | 'strings' | 'locale'>
		children: Snippet
	}

	let {
		source,
		hasStoredEmail,
		pendingGravatar = false,
		error = null,
		upload,
		children,
	}: Props = $props()

	const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/avif'

	/** Mirrors `BODY_LIMITS.avatar`, for feedback before the upload starts. */
	const MAX_SIZE = 2 * 1024 * 1024

	/** When to look again for the import registration started, in ms after load. */
	const RECHECKS = [1500, 4000]

	const current = v.object({ avatarUrl: v.nullable(v.string()) })

	/* The field the upload form posts; the drop zone hands it the chosen file. */
	let picker = $state<HTMLInputElement | null>(null)

	let file = $state<File | null>(null)

	let email = $state('')

	// svelte-ignore state_referenced_locally
	let checking = $state(pendingGravatar)

	/* The form being posted, until the page it answers with replaces this one. */
	let busy = $state<'upload' | 'remove' | 'gravatar' | null>(null)

	/* Until script runs nothing can enable a button again, so they only check their fields once it does. */
	let mounted = $state(false)

	onMount(() => {
		mounted = true
	})

	function choose(chosen: File | null) {
		file = chosen

		if (picker !== null) {
			const transfer = new DataTransfer()

			if (chosen !== null) {
				transfer.items.add(chosen)
			}

			picker.files = transfer.files
		}
	}

	async function recheck(last: boolean) {
		try {
			const response = await fetch('/api/account/avatar')
			const body = v.safeParse(current, await response.json())

			if (body.success && body.output.avatarUrl !== null) {
				globalThis.location.reload()

				return
			}
		} catch {
			/* The import is a convenience; the user can still pick a picture below. */
		}

		if (last) {
			checking = false
		}
	}

	$effect(() => {
		if (!pendingGravatar) {
			return
		}

		const timers = RECHECKS.map((delay, index) =>
			globalThis.setTimeout(() => recheck(index === RECHECKS.length - 1), delay),
		)

		return () => {
			for (const timer of timers) {
				globalThis.clearTimeout(timer)
			}
		}
	})
</script>

<svelte:window
	onpageshow={(event) => {
		if (event.persisted) {
			busy = null
		}
	}}
/>

<section aria-labelledby="avatar-heading" class="flex max-w-xl flex-col gap-4">
	<h2 id="avatar-heading" class="text-body-lg font-medium">Avatar</h2>

	<div class="flex items-center gap-4">
		{@render children()}
		<div class="flex min-w-0 flex-col items-start gap-2">
			<p class="text-body leading-normal text-muted-foreground">
				{#if checking}
					Looking for a Gravatar for your email…
				{:else if source === null}
					Your initials stand in until you add a picture.
				{:else if source === 'gravatar'}
					Imported from Gravatar.
				{:else}
					Your uploaded picture.
				{/if}
			</p>
			{#if source !== null}
				<form
					method="post"
					action="/account"
					data-astro-reload
					class="m-0"
					onsubmit={() => (busy = 'remove')}
				>
					<input type="hidden" name="intent" value="avatar-remove" />
					<Button size="sm" variant="secondary" type="submit" disabled={busy !== null}>
						{busy === 'remove' ? 'Removing…' : 'Remove avatar'}
					</Button>
				</form>
			{/if}
		</div>
	</div>

	{#if error !== null}
		<p role="alert" class="m-0 text-body text-destructive">{error}</p>
	{/if}

	<form
		method="post"
		action="/account"
		enctype="multipart/form-data"
		data-astro-reload
		class="m-0 flex flex-col items-start gap-3"
		onsubmit={() => (busy = 'upload')}
	>
		<input type="hidden" name="intent" value="avatar" />
		<input
			bind:this={picker}
			type="file"
			name="picture"
			accept={ACCEPT}
			class="sr-only"
			tabindex="-1"
			aria-hidden="true"
		/>
		<!-- The drop zone needs script; without it the plain file field below is the picker. -->
		<FileUpload
			{...upload}
			class="noscript:hidden"
			accept={ACCEPT}
			meta="JPEG, PNG, WebP, GIF or AVIF"
			disabled={busy !== null}
			maxSize={MAX_SIZE}
			multiple={false}
			onselect={(files) => choose(files[0] ?? null)}
		/>
		<noscript>
			<Input type="file" name="picture" accept={ACCEPT} aria-label="Choose a picture" />
		</noscript>
		<Button type="submit" disabled={mounted && (file === null || busy !== null)}>
			{busy === 'upload' ? 'Uploading…' : 'Upload picture'}
		</Button>
	</form>

	<form
		method="post"
		action="/account"
		data-astro-reload
		class="m-0 flex flex-col items-start gap-3"
		onsubmit={() => (busy = 'gravatar')}
	>
		<input type="hidden" name="intent" value="avatar" />
		<input type="hidden" name="source" value="gravatar" />
		<div class="group/field flex w-full min-w-0 flex-col gap-1.5">
			{#if !hasStoredEmail}
				<label for="gravatar-email" class="text-label text-foreground">Gravatar email</label>
				<Input
					id="gravatar-email"
					name="email"
					type="email"
					autocomplete="email"
					required
					bind:value={email}
				/>
			{/if}
			<p class="m-0 text-field-note text-muted-foreground">
				{EMAIL_HELPER}
				{#if !hasStoredEmail}The address entered here is used once and isn't saved to your profile.{/if}
			</p>
		</div>
		<Button
			type="submit"
			variant="secondary"
			disabled={mounted && ((!hasStoredEmail && email === '') || busy !== null)}
		>
			{#if busy === 'gravatar'}
				Importing…
			{:else if source === 'gravatar'}
				Refresh from Gravatar
			{:else}
				Import from Gravatar
			{/if}
		</Button>
	</form>
</section>
