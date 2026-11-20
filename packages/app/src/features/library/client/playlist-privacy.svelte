<script lang="ts">
	import { ToggleGroup, ToggleGroupItem } from '@sousvide/ui/toggle-group'

	/* ToggleGroup shares its radio group through Svelte context, so the items must render inside Svelte. */
	let { options, value }: { options: readonly string[]; value: string } = $props()
</script>

<ToggleGroup variant="compact" label="Privacy" name="privacy" {value} class="self-start">
	{#each options as option (option)}
		<ToggleGroupItem value={option}>
			<span class="capitalize">{option}</span>
		</ToggleGroupItem>
	{/each}
</ToggleGroup>
