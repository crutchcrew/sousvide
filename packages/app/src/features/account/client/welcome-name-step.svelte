<!--
  Step 1: the display name, with a live preview of how it will read. A plain form field: the server
  renders it with the stored (or just-posted) name, and the preview follows what is typed once this
  hydrates. Nothing is saved until Continue.
-->
<script lang="ts">
	import { AvatarPreview } from '@sousvide/ui/avatar'
	import { Input } from '@sousvide/ui/input'

	import { namePreview } from '#/lib/welcome-steps'

	interface Props {
		username: string
		/** The name to start from: the stored one, or what was just posted. */
		initialName: string
		/** The stored picture, shown next to the name. */
		avatarSrc: string | null
		/** What is wrong with the posted name. */
		error: string | null
	}

	let { username, initialName, avatarSrc, error }: Props = $props()

	const id = $props.id()

	// svelte-ignore state_referenced_locally
	let name = $state(initialName)

	const preview = $derived(namePreview(username, name))
</script>

<div class="flex flex-col gap-1.5">
	<label for="{id}-name" class="text-label">Display name</label>
	<Input
		id="{id}-name"
		name="displayName"
		bind:value={name}
		maxlength={50}
		autocomplete="name"
		placeholder={username}
		aria-describedby="{id}-count"
		aria-invalid={error === null ? undefined : true}
	/>
	<p id="{id}-count" class="m-0 text-field-note text-muted-foreground">
		{name.length} of 50 characters.
	</p>
	{#if error !== null}
		<p role="alert" class="m-0 text-field-note font-medium text-destructive">{error}</p>
	{/if}
</div>
<!-- The preview's text changes in place, so the input keeps its focus and caret. -->
<div class="flex min-w-0 items-center gap-3.5 rounded-xl bg-muted px-3.5 py-3">
	<AvatarPreview name={preview.initialSource} src={avatarSrc} size="md" />
	<div class="flex min-w-0 flex-col leading-[1.35]">
		<strong class="text-[17px] font-semibold wrap-anywhere">{preview.name}</strong>
		<span class="text-field-note text-muted-foreground">{preview.note}</span>
	</div>
</div>
