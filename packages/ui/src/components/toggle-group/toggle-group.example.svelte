<script lang="ts">
	import { MonitorIcon, MoonIcon, SunIcon } from '@lucide/svelte'
	import type { ComponentProps } from 'svelte'

	import ToggleGroupItem from './toggle-group-item.svelte'
	import ToggleGroup from './toggle-group.svelte'

	type Props = Pick<ComponentProps<typeof ToggleGroup>, 'variant'>

	let { variant = 'fill' }: Props = $props()

	let privacy = $state<string | null>('public')

	let scheme = $state<string | null>('system')

	let submitted = $state('Not submitted yet')
</script>

<form
	class="flex max-w-sm flex-col items-start gap-stack"
	onsubmit={(event) => {
		event.preventDefault()
		const data = new FormData(event.currentTarget)
		submitted = [...data].map(([name, value]) => `${name}=${String(value)}`).join(' ')
	}}
>
	{#if variant === 'icons'}
		<ToggleGroup variant="icons" label="Theme" name="scheme" bind:value={scheme}>
			<ToggleGroupItem value="light" aria-label="Light"
				><SunIcon aria-hidden="true" /></ToggleGroupItem
			>
			<ToggleGroupItem value="dark" aria-label="Dark"
				><MoonIcon aria-hidden="true" /></ToggleGroupItem
			>
			<ToggleGroupItem value="system" aria-label="System"
				><MonitorIcon aria-hidden="true" /></ToggleGroupItem
			>
		</ToggleGroup>
	{:else}
		<ToggleGroup {variant} label="Privacy" name="privacy" bind:value={privacy}>
			<ToggleGroupItem value="public">Public</ToggleGroupItem>
			<ToggleGroupItem value="unlisted">Unlisted</ToggleGroupItem>
			<ToggleGroupItem value="private" disabled>Private</ToggleGroupItem>
		</ToggleGroup>
	{/if}
	<button type="submit" class="text-body underline">Submit</button>
	<p role="status" class="text-body text-muted-foreground">{submitted}</p>
</form>
