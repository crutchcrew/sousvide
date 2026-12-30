<!-- `Player.SettingsSpeed`: the playback speed slider. -->
<script lang="ts">
	import { GaugeIcon } from '@lucide/svelte'
	import { formatExact } from '@sousvide/ui/format'

	import { getPlayerContext, SPEEDS } from '../player.state'
	import SliderRow from './slider-row.svelte'

	const player = getPlayerContext()

	function speedLabel(rate: number) {
		return rate === 1 ? 'Normal' : `${formatExact(rate, player.locale)}x`
	}
</script>

<SliderRow
	icon={GaugeIcon}
	label="Playback speed"
	hint={speedLabel(player.playbackRate)}
	index={Math.max(0, SPEEDS.indexOf(player.playbackRate))}
	stops={SPEEDS.map(speedLabel)}
	onchange={(i) => player.setSpeed(SPEEDS[i] ?? 1)}
/>
