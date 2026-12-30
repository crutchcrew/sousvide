<!-- `Player.SettingsCaptions`: the caption track, or Off, and how captions look, when the video has captions. -->
<script lang="ts">
	import { ClosedCaptionIcon } from '@lucide/svelte'
	import { MenuRadioItem, MenuSeparator, MenuSub } from '@sousvide/ui/menu'

	import { getPlayerContext } from '../player.state'
	import CaptionStyle from './caption-style.svelte'
	import { row, rowIcon } from './rows'

	const player = getPlayerContext()

	const hint = $derived(
		player.textTracks.find((t) => t.id === player.activeTextTrack)?.label ?? 'Off',
	)
</script>

{#if player.textTracks.length > 0}
	<MenuSub class={row} {hint} title="Captions">
		{#snippet label()}<ClosedCaptionIcon class={rowIcon} />Captions{/snippet}
		<!-- Above the tracks, which can fill the menu many times over. -->
		<MenuSub class={row} label="Caption style" title="Caption style">
			<CaptionStyle />
		</MenuSub>
		<MenuSeparator />
		<MenuRadioItem
			checked={player.activeTextTrack === null}
			onSelect={() => player.setTextTrack(null)}
		>
			Off
		</MenuRadioItem>
		{#each player.textTracks as track (track.id)}
			<MenuRadioItem
				class={row}
				checked={player.activeTextTrack === track.id}
				onSelect={() => player.setTextTrack(track.id)}
			>
				{track.label}
			</MenuRadioItem>
		{/each}
	</MenuSub>
{/if}
