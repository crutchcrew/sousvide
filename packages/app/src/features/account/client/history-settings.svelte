<!-- The "History" checkboxes of Settings → Recommendations; each change saves at once. -->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'

	interface Props {
		watchHistory: boolean
		savePlayerPosition: boolean
	}

	const props: Props = $props()

	/* The page is server-rendered with these; the checkboxes own them from here on. */
	// svelte-ignore state_referenced_locally
	let watchHistory = $state(props.watchHistory)

	// svelte-ignore state_referenced_locally
	let savePlayerPosition = $state(props.savePlayerPosition)

	let saving = $state(false)

	let message = $state('')

	let failed = $state(false)

	async function save() {
		saving = true
		failed = false
		message = 'Saving…'

		try {
			const response = await fetch('/api/account/preferences', {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ watchHistory, savePlayerPosition }),
			})

			if (!response.ok) {
				throw new Error('Could not save your changes')
			}

			message = 'Changes saved.'
		} catch (error) {
			failed = true
			message = error instanceof Error ? error.message : 'Could not save your changes'
		} finally {
			saving = false
		}
	}
</script>

<div role="group" aria-label="History" class="flex flex-col gap-0.5">
	<Checkbox
		class="items-start py-1.5"
		bind:checked={watchHistory}
		disabled={saving}
		onchange={save}
	>
		<span>
			Watch History
			<small class="mt-0.5 block text-field-note font-normal text-muted-foreground">
				Allow to store your video watch history
			</small>
		</span>
	</Checkbox>
	<Checkbox
		class="items-start py-1.5"
		bind:checked={savePlayerPosition}
		disabled={saving || !watchHistory}
		onchange={save}
	>
		<span>
			Video watch progress
			<small class="mt-0.5 block text-field-note font-normal text-muted-foreground">
				Allow to store video playback progress
			</small>
		</span>
	</Checkbox>
</div>
<p
	role="status"
	aria-live="polite"
	class="text-body empty:sr-only data-failed:text-destructive"
	data-failed={failed || undefined}
>
	{message}
</p>
