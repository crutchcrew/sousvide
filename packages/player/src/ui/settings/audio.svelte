<!-- `Player.SettingsAudio`: the audio language, when the video has more than one. -->
<script lang="ts">
	import { LanguagesIcon } from '@lucide/svelte'
	import { MenuRadioItem, MenuSub } from '@sousvide/ui/menu'

	import { getPlayerContext } from '../player.state'
	import { row, rowIcon } from './rows'

	const player = getPlayerContext()

	const languageNames = new Intl.DisplayNames(undefined, { type: 'language' })

	// oxlint-disable-next-line eslint/func-style
	const languageLabel = (l: string) => {
		try {
			return languageNames.of(l) ?? l
		} catch {
			return l
		}
	}

	const hint = $derived.by(() => {
		const active = player.audioLanguages.find((e) => e.active)

		return active ? languageLabel(active.language) : ''
	})
</script>

{#if player.audioLanguages.length > 1}
	<MenuSub class={row} {hint} title="Audio language">
		{#snippet label()}<LanguagesIcon class={rowIcon} />Audio language{/snippet}
		{#each player.audioLanguages as entry (entry.language)}
			<MenuRadioItem
				class={row}
				checked={entry.active}
				onSelect={() => player.setAudioLanguage(entry.language)}
			>
				{languageLabel(entry.language)}
			</MenuRadioItem>
		{/each}
	</MenuSub>
{/if}
