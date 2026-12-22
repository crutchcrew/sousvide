<!-- `Player.SettingsCaptions`: the caption track, or Off, when the video has captions. -->
<script lang="ts">
	import { ClosedCaptionIcon } from '@lucide/svelte'
	import { MenuRadioItem, MenuSub } from '@sousvide/ui/menu'

	import { getPlayerContext } from '../player.state'
	import { row, rowIcon } from './rows'

	const player = getPlayerContext()

	const hint = $derived(
		player.textTracks.find((t) => t.id === player.activeTextTrack)?.label ?? 'Off',
	)
</script>

{#if player.textTracks.length > 0}
	<MenuSub class={row} {hint} title="Captions">
		{#snippet label()}<ClosedCaptionIcon class={rowIcon} />Captions{/snippet}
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
