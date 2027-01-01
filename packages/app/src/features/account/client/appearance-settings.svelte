<!--
  Theme (light, dark, system). The choice applies at once, then saves on the account. `profile` is
  the short control under Profile; `page` is the Appearance tab.
-->
<script lang="ts">
	import { MonitorIcon, MoonIcon, SunIcon } from '@lucide/svelte'
	import { ToggleGroup, ToggleGroupItem } from '@sousvide/ui/toggle-group'

	import {
		applyColorScheme,
		COLOR_SCHEME_LABELS,
		parseColorScheme,
		saveColorScheme,
		type ColorScheme,
	} from '#/lib/appearance'

	let { scheme: initialScheme, variant }: { scheme: ColorScheme; variant: 'profile' | 'page' } =
		$props()

	/* The page is server-rendered with these; the controls own them from here on. */
	// svelte-ignore state_referenced_locally
	let scheme = $state(initialScheme)

	let status = $state('')

	const icons = { light: SunIcon, dark: MoonIcon, system: MonitorIcon }

	const schemeOrder = ['system', 'light', 'dark'] as const satisfies readonly ColorScheme[]

	async function save(change: Promise<void>) {
		status = 'Saving…'

		try {
			await change
			status = 'Saved.'
		} catch {
			status = 'Could not save your choice; it applies in this browser only.'
		}
	}

	function chooseScheme(next: string) {
		scheme = parseColorScheme(next) ?? scheme
		applyColorScheme(scheme)
		// oxlint-disable-next-line eslint/no-void
		void save(saveColorScheme(scheme))
	}
</script>

{#snippet themeControl(controlVariant: 'fill' | 'compact')}
	<ToggleGroup
		variant={controlVariant}
		label="Theme"
		name="colorScheme"
		value={scheme}
		onValueChange={chooseScheme}
	>
		{#each schemeOrder as option (option)}
			{const Icon = $derived(icons[option])}
			<ToggleGroupItem value={option}>
				<Icon aria-hidden="true" />
				{COLOR_SCHEME_LABELS[option]}
			</ToggleGroupItem>
		{/each}
	</ToggleGroup>
{/snippet}

{#if variant === 'profile'}
	<div class="flex flex-col gap-4">
		<div class="flex flex-col gap-1">
			<span class="text-label">Appearance</span>
			<span class="text-field-note text-muted-foreground">
				{status || 'System follows your device setting.'}
			</span>
		</div>
		<div class="w-full sm:w-72">{@render themeControl('fill')}</div>
	</div>
{:else}
	<div class="flex max-w-160 flex-col gap-8">
		<section aria-labelledby="appearance-theme" class="flex flex-col gap-2">
			<h2 id="appearance-theme" class="text-body-lg font-medium">Theme</h2>
			<p class="text-body leading-normal text-muted-foreground">
				Follow your device, or always use light or dark.
			</p>
			<div class="mt-1 self-start">{@render themeControl('compact')}</div>
			<p role="status" aria-live="polite" class="text-field-note text-muted-foreground">{status}</p>
		</section>
	</div>
{/if}
