<!-- The "History" checkboxes of Settings → Recommendations; each change saves at once. -->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'

	import PreferenceGroup from './preference-group.svelte'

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
</script>

<PreferenceGroup
	patch={() => ({ watchHistory, savePlayerPosition })}
	aria-label="History"
	class="flex flex-col gap-0.5"
>
	{#snippet children(saving, save)}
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
	{/snippet}
</PreferenceGroup>
