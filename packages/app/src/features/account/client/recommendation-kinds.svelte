<!-- The "Show in recommendations" checkboxes of Settings → Recommendations; each change saves at once. -->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'

	interface Props {
		recommendVods: boolean
		recommendLive: boolean
		recommendStations: boolean
	}

	const props: Props = $props()

	/* The page is server-rendered with these; the checkboxes own them from here on. */
	// svelte-ignore state_referenced_locally
	let recommendVods = $state(props.recommendVods)

	// svelte-ignore state_referenced_locally
	let recommendLive = $state(props.recommendLive)

	// svelte-ignore state_referenced_locally
	let recommendStations = $state(props.recommendStations)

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
				body: JSON.stringify({ recommendVods, recommendLive, recommendStations }),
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

<div role="group" aria-labelledby="recs-types-heading" class="flex flex-col gap-1">
	<Checkbox class="min-h-6.25" bind:checked={recommendVods} disabled={saving} onchange={save}>
		VODs (past live streams)
	</Checkbox>
	<Checkbox class="min-h-6.25" bind:checked={recommendLive} disabled={saving} onchange={save}
		>Live streams</Checkbox
	>
	<Checkbox class="min-h-6.25" bind:checked={recommendStations} disabled={saving} onchange={save}>
		Stations (24/7 streams)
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
