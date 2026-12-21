<!-- `Player.SettingsFullscreen`: the other fullscreen this device offers, where there is one (iPhone). -->
<script lang="ts">
	import { FullscreenIcon, MaximizeIcon } from '@lucide/svelte'
	import { MenuItem } from '@sousvide/ui/menu'

	import { getPlayerContext } from '../player.state'
	import { row, rowIcon } from './rows'

	const player = getPlayerContext()
</script>

{#if player.fullscreenRow === 'native'}
	<!-- Apple's own player: fills the screen and hides Safari's toolbar (a standalone app has none), but not these controls. -->
	<MenuItem class={row} onSelect={() => player.nativeFullscreen()}>
		<MaximizeIcon class={rowIcon} />Native fullscreen
	</MenuItem>
{:else if player.fullscreenRow === 'in-page' && !player.inPageFullscreen}
	<!-- Keeps these controls, so segments can be skipped and settings changed; Safari's toolbars stay. -->
	<MenuItem class={row} onSelect={() => player.enterInPageFullscreen()}>
		<FullscreenIcon class={rowIcon} />Fullscreen with controls
	</MenuItem>
{/if}
