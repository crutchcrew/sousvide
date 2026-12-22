<!-- `Player.SettingsItem`: a row the page adds to the settings, styled like the player's own. -->
<script lang="ts">
	import { MenuItem } from '@sousvide/ui/menu'
	import type { Snippet } from 'svelte'

	import { row } from './rows'

	let { onselect, children }: { onselect: () => void; children: Snippet } = $props()
</script>

<MenuItem class={row} onSelect={onselect}>
	{@render children()}
</MenuItem>
