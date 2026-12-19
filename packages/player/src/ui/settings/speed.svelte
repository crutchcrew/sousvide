<!-- `Player.SettingsSpeed`: the playback speed slider. -->
<script lang="ts">
	import { GaugeIcon } from '@lucide/svelte'

	import { getPlayerContext } from '../player.state'
	import SliderRow from './slider-row.svelte'

	const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

	const player = getPlayerContext()

	// oxlint-disable-next-line eslint/func-style
	const speedLabel = (r: number) => (r === 1 ? 'Normal' : `${r}x`)
</script>

<SliderRow
	icon={GaugeIcon}
	label="Playback speed"
	hint={speedLabel(player.playbackRate)}
	index={Math.max(0, SPEEDS.indexOf(player.playbackRate))}
	stops={SPEEDS.map(speedLabel)}
	onchange={(i) => player.setSpeed(SPEEDS[i] ?? 1)}
/>
