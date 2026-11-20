<!-- The "Hide AI-generated channels" checkbox of Settings → Recommendations; the change saves at once. -->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'

	interface Props {
		hideAiChannels: boolean
	}

	const props: Props = $props()

	/* The page is server-rendered with this; the checkbox owns it from here on. */
	// svelte-ignore state_referenced_locally
	let hideAiChannels = $state(props.hideAiChannels)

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
				body: JSON.stringify({ hideAiChannels }),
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

<div role="group" aria-labelledby="recs-ai-heading" class="flex flex-col gap-1">
	<Checkbox class="min-h-6.25" bind:checked={hideAiChannels} disabled={saving} onchange={save}>
		Hide AI-generated channels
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
