<!-- `Player.SettingsQuality`: the quality slider, from the lowest level to Auto. -->
<script lang="ts">
	import { HdIcon } from '@lucide/svelte'

	import { qualityLabel, sameQuality, type QualitySelection } from '../../engine/quality'
	import { getPlayerContext } from '../player.state'
	import SliderRow from './slider-row.svelte'

	const player = getPlayerContext()

	const hint = $derived(
		player.selectedQuality === null ? 'Auto' : qualityLabel(player.selectedQuality),
	)

	// Slider stops: the levels ascending (the engine sorts them), then Auto at the right end.
	const stops = $derived<(QualitySelection | null)[]>([...player.qualityLevels, null])

	const index = $derived.by(() => {
		const selected = player.selectedQuality

		const found = stops.findIndex((stop) =>
			stop === null ? selected === null : selected !== null && sameQuality(stop, selected),
		)

		return Math.max(0, found)
	})

	const labels = $derived(stops.map((stop) => (stop ? qualityLabel(stop) : 'Auto')))
</script>

<SliderRow
	icon={HdIcon}
	label="Quality"
	{hint}
	{index}
	stops={labels}
	onchange={(i) => player.setQuality(stops[i] ?? null)}
/>
