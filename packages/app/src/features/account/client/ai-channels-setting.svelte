<!-- The "Hide AI-generated channels" checkbox of Settings → Recommendations; the change saves at once. -->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'

	import PreferenceGroup from './preference-group.svelte'

	interface Props {
		hideAiChannels: boolean
	}

	const props: Props = $props()

	/* The page is server-rendered with this; the checkbox owns it from here on. */
	// svelte-ignore state_referenced_locally
	let hideAiChannels = $state(props.hideAiChannels)
</script>

<PreferenceGroup
	patch={() => ({ hideAiChannels })}
	aria-labelledby="recs-ai-heading"
	class="flex flex-col gap-1"
>
	{#snippet children(saving, save)}
		<Checkbox class="min-h-6.25" bind:checked={hideAiChannels} disabled={saving} onchange={save}>
			Hide AI-generated channels
		</Checkbox>
	{/snippet}
</PreferenceGroup>
