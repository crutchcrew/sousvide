<!-- `Player.SettingsSleepTimer`: when `Player.SleepTimer` stops the video; a live stream or a station has no end to stop at. -->
<script lang="ts">
	import { MoonIcon } from '@lucide/svelte'
	import { formatMinutes } from '@sousvide/ui/format'
	import { MenuRadioItem, MenuSub } from '@sousvide/ui/menu'

	import { getPlayerContext } from '../player.state'
	import { SLEEP_MINUTES, sleepTimer } from '../sleep-timer'
	import { row, rowIcon } from './rows'

	const player = getPlayerContext()
</script>

<MenuSub class={row} hint={sleepTimer.hint(player.locale)} title="Sleep timer">
	{#snippet label()}<MoonIcon class={rowIcon} />Sleep timer{/snippet}
	<MenuRadioItem
		class={row}
		checked={sleepTimer.choice === null}
		onSelect={() => sleepTimer.set(null)}
	>
		Off
	</MenuRadioItem>
	{#each SLEEP_MINUTES as minutes (minutes)}
		<MenuRadioItem
			class={row}
			checked={sleepTimer.choice === minutes}
			onSelect={() => sleepTimer.set(minutes)}
		>
			{formatMinutes(minutes, player.locale)}
		</MenuRadioItem>
	{/each}
	{#if !player.live && !player.station}
		<MenuRadioItem
			class={row}
			checked={sleepTimer.choice === 'end'}
			onSelect={() => sleepTimer.set('end')}
		>
			End of video
		</MenuRadioItem>
	{/if}
</MenuSub>
