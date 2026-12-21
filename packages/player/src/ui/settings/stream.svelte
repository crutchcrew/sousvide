<!-- `Player.SettingsStream`: the protocol to stream over, when the video offers more than one. -->
<script lang="ts">
	import { NetworkIcon } from '@lucide/svelte'
	import { MenuRadioItem, MenuSub } from '@sousvide/ui/menu'

	import { getPlayerContext } from '../player.state'
	import { row, rowIcon } from './rows'

	const player = getPlayerContext()
</script>

{#if player.sources.length > 1}
	<MenuSub class={row} hint={player.protocol?.toUpperCase()} title="Stream">
		{#snippet label()}<NetworkIcon class={rowIcon} />Stream{/snippet}
		{#each player.sources as source (source)}
			<MenuRadioItem
				class={row}
				checked={player.protocol === source}
				onSelect={() => player.setProtocol(source)}
			>
				{source.toUpperCase()}
			</MenuRadioItem>
		{/each}
	</MenuSub>
{/if}
