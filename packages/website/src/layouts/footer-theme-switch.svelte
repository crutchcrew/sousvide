<!-- The footer's icon-only theme switch: light, dark or the system setting. -->
<script module lang="ts">
	export const footerThemeSwitchKeys = [
		'theme.label',
		'theme.light',
		'theme.dark',
		'theme.system',
	] as const
</script>

<script lang="ts">
	import { MonitorIcon, MoonIcon, SunIcon } from '@lucide/svelte'
	import { ToggleGroup, ToggleGroupItem } from '@sousvide/ui/toggle-group'
	import { onMount } from 'svelte'

	import { applyScheme, currentScheme, isScheme, type Scheme } from '../lib/appearance'

	let { messages }: { messages: Record<(typeof footerThemeSwitchKeys)[number], string> } = $props()

	let scheme = $state<Scheme>('system')

	function sync() {
		scheme = currentScheme()
	}

	onMount(() => {
		sync()
		document.addEventListener('sousvide:appearance', sync)

		return () => {
			document.removeEventListener('sousvide:appearance', sync)
		}
	})

	function choose(value: string) {
		if (isScheme(value)) {
			applyScheme(value)
		}
	}
</script>

<ToggleGroup
	variant="icons"
	label={messages['theme.label']}
	value={scheme}
	onValueChange={choose}
	class="w-auto max-md:h-auto"
>
	<ToggleGroupItem
		value="light"
		aria-label={messages['theme.light']}
		class="max-md:h-11 max-md:w-11"
	>
		<SunIcon aria-hidden="true" />
	</ToggleGroupItem>
	<ToggleGroupItem value="dark" aria-label={messages['theme.dark']} class="max-md:h-11 max-md:w-11">
		<MoonIcon aria-hidden="true" />
	</ToggleGroupItem>
	<ToggleGroupItem
		value="system"
		aria-label={messages['theme.system']}
		class="max-md:h-11 max-md:w-11"
	>
		<MonitorIcon aria-hidden="true" />
	</ToggleGroupItem>
</ToggleGroup>
