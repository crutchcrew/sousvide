<!-- The "Hide watched" checkbox of the subscriptions feed; saving reloads so the server filters the list. -->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'

	interface Props {
		hideWatched: boolean
	}

	const props: Props = $props()

	/* The page is server-rendered with this; the checkbox owns it from here on. */
	// svelte-ignore state_referenced_locally
	let hideWatched = $state(props.hideWatched)

	let saving = $state(false)

	let message = $state('')

	async function save() {
		const wanted = hideWatched
		saving = true
		message = ''

		try {
			const response = await fetch('/api/account/preferences', {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ hideWatched: wanted }),
			})

			if (!response.ok) {
				throw new Error('Could not save your changes')
			}

			location.reload()
		} catch (error) {
			hideWatched = !wanted
			message = error instanceof Error ? error.message : 'Could not save your changes'
			saving = false
		}
	}
</script>

<div class="flex items-center gap-3">
	<Checkbox bind:checked={hideWatched} disabled={saving} onchange={save}>Hide watched</Checkbox>
	<p role="status" aria-live="polite" class="m-0 text-body text-destructive empty:hidden">
		{message}
	</p>
</div>
