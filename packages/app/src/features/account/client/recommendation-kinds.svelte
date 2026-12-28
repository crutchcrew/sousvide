<!-- The "Show in recommendations" checkboxes of Settings → Recommendations; each change saves at once. -->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'

	import PreferenceGroup from './preference-group.svelte'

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
</script>

<PreferenceGroup
	patch={() => ({ recommendVods, recommendLive, recommendStations })}
	aria-labelledby="recs-types-heading"
	class="flex flex-col gap-1"
>
	{#snippet children(saving, save)}
		<Checkbox class="min-h-6.25" bind:checked={recommendVods} disabled={saving} onchange={save}>
			VODs (past live streams)
		</Checkbox>
		<Checkbox class="min-h-6.25" bind:checked={recommendLive} disabled={saving} onchange={save}>
			Live streams
		</Checkbox>
		<Checkbox class="min-h-6.25" bind:checked={recommendStations} disabled={saving} onchange={save}>
			Stations (24/7 streams)
		</Checkbox>
	{/snippet}
</PreferenceGroup>
