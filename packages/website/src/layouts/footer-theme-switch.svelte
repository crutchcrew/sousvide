<!-- The footer's icon-only theme switch: light, dark or the system setting. -->
<script lang="ts">
	import { MonitorIcon, MoonIcon, SunIcon } from '@lucide/svelte'
	import { ToggleGroup, ToggleGroupItem } from '@sousvide/ui/toggle-group'
	import { onMount } from 'svelte'

	import { t, type Locale } from '#/i18n/index'

	import { applyScheme, currentScheme, isScheme, type Scheme } from '../lib/appearance'

	let { locale }: { locale: Locale } = $props()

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
	label={t(locale, 'theme.label')}
	value={scheme}
	onValueChange={choose}
	class="w-auto max-md:h-auto"
>
	<ToggleGroupItem
		value="light"
		aria-label={t(locale, 'theme.light')}
		class="max-md:h-11 max-md:w-11"
	>
		<SunIcon aria-hidden="true" />
	</ToggleGroupItem>
	<ToggleGroupItem
		value="dark"
		aria-label={t(locale, 'theme.dark')}
		class="max-md:h-11 max-md:w-11"
	>
		<MoonIcon aria-hidden="true" />
	</ToggleGroupItem>
	<ToggleGroupItem
		value="system"
		aria-label={t(locale, 'theme.system')}
		class="max-md:h-11 max-md:w-11"
	>
		<MonitorIcon aria-hidden="true" />
	</ToggleGroupItem>
</ToggleGroup>
