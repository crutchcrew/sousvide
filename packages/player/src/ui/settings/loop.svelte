<!-- `Player.SettingsLoop`: loops a video; a live stream or a station has no end to loop at. -->
<script lang="ts">
	import { Repeat1Icon } from '@lucide/svelte'
	import { MenuCheckboxItem } from '@sousvide/ui/menu'

	import { getPlayerContext } from '../player.state'
	import { row, rowIcon } from './rows'

	const player = getPlayerContext()
</script>

{#if !player.live && !player.station}
	<MenuCheckboxItem class={row} bind:checked={() => player.loop, (v) => player.setLoop(v)}>
		<Repeat1Icon class={rowIcon} />Loop
	</MenuCheckboxItem>
{/if}
