<script lang="ts">
	import { MonitorIcon, MoonIcon, SunIcon } from '@lucide/svelte'

	import {
		applyColorScheme,
		saveColorScheme,
		type ColorScheme,
		type ThemeStrings,
	} from '#/lib/appearance'

	let {
		scheme = $bindable(),
		authenticated = false,
		menu = false,
		strings,
	}: {
		scheme: ColorScheme
		authenticated?: boolean
		menu?: boolean
		strings: ThemeStrings
	} = $props()

	const themes = [
		{ value: 'system', icon: MonitorIcon },
		{ value: 'light', icon: SunIcon },
		{ value: 'dark', icon: MoonIcon },
	] as const

	/* Saves run one after another so the last selection is the one persisted. */
	let saving: Promise<unknown> = Promise.resolve()

	function choose(next: ColorScheme) {
		scheme = next
		applyColorScheme(next)

		/* The cookie preserves the choice even if the account save fails. */
		if (authenticated) {
			saving = saving.then(() => saveColorScheme(next)).catch(() => null)
		}
	}

	function moveTheme(event: KeyboardEvent, current: ColorScheme) {
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
			return
		}

		event.preventDefault()

		if (menu) {
			event.stopPropagation()
		}

		const index = themes.findIndex((theme) => theme.value === current)
		const direction = event.key === 'ArrowRight' ? 1 : -1
		const next = themes[(index + direction + themes.length) % themes.length]

		if (!next || !(event.currentTarget instanceof HTMLElement)) {
			return
		}

		choose(next.value)
		event.currentTarget.parentElement
			?.querySelector<HTMLButtonElement>(`[data-scheme="${next.value}"]`)
			?.focus()
	}
</script>

<div
	role={menu ? 'group' : 'radiogroup'}
	aria-label={strings.label}
	class="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-full bg-search-fill p-0.75"
>
	{#each themes as theme (theme.value)}
		<button
			type="button"
			role={menu ? 'menuitemradio' : 'radio'}
			aria-label={strings[theme.value]}
			title={strings[theme.value]}
			aria-checked={scheme === theme.value}
			data-scheme={theme.value}
			tabindex={menu || scheme !== theme.value ? -1 : 0}
			class="inline-flex h-6.5 w-8 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-[background-color,box-shadow,color,border-color] duration-hover ease-[ease] outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring aria-checked:bg-toggle-thumb-fill aria-checked:text-foreground"
			onclick={() => choose(theme.value)}
			onkeydown={(event) => moveTheme(event, theme.value)}
		>
			<theme.icon class="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
		</button>
	{/each}
</div>
