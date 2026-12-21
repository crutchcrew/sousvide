<!-- `Player.SettingsAmbient`: turns `Player.Ambient`'s glow on and off; dark mode only, like the glow. -->
<script lang="ts">
	import { LightbulbIcon } from '@lucide/svelte'
	import { MenuCheckboxItem } from '@sousvide/ui/menu'

	import { getPlayerContext } from '../player.state'
	import { row, rowIcon } from './rows'

	const player = getPlayerContext()
</script>

<MenuCheckboxItem
	class={[row, 'hidden dark:flex']}
	bind:checked={() => player.ambientLight, (v) => player.setAmbientLight(v)}
>
	<LightbulbIcon class={rowIcon} />Ambient light
</MenuCheckboxItem>
