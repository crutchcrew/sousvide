<!-- The caption style view of `Player.SettingsCaptions`: text size, text color and background opacity. -->
<script lang="ts">
	import { ALargeSmallIcon, BlendIcon, PaletteIcon } from '@lucide/svelte'
	import { ToggleGroup, ToggleGroupItem } from '@sousvide/ui/toggle-group'

	import {
		CAPTION_BACKGROUNDS,
		CAPTION_COLORS,
		CAPTION_SIZES,
		type CaptionStyle,
	} from '../../engine/captions'
	import { getPlayerContext } from '../player.state'
	import { rowIcon } from './rows'
	import SliderRow from './slider-row.svelte'

	const player = getPlayerContext()

	const style = $derived(player.captionStyle)

	const COLOR_LABELS: Record<CaptionStyle['color'], string> = {
		white: 'White',
		yellow: 'Yellow',
		cyan: 'Cyan',
	}

	function percent(value: number) {
		return `${value}%`
	}
</script>

<!-- A menu control keeps its left and right keys, which would otherwise go back to the caption tracks. -->
<div data-slot="menu-control">
	<SliderRow
		icon={ALargeSmallIcon}
		label="Text size"
		hint={percent(style.size)}
		index={CAPTION_SIZES.indexOf(style.size)}
		stops={CAPTION_SIZES.map(percent)}
		onchange={(i) => player.setCaptionStyle({ size: CAPTION_SIZES[i] })}
	/>
	<div class="flex flex-col gap-2 px-2.5 py-2 text-body">
		<span aria-hidden="true" class="flex items-center gap-2.5">
			<PaletteIcon class={rowIcon} />Text color
		</span>
		<ToggleGroup
			label="Text color"
			value={style.color}
			onValueChange={(value) =>
				player.setCaptionStyle({ color: CAPTION_COLORS.find((color) => color === value) })}
		>
			{#each CAPTION_COLORS as color (color)}
				<ToggleGroupItem value={color}>{COLOR_LABELS[color]}</ToggleGroupItem>
			{/each}
		</ToggleGroup>
	</div>
	<SliderRow
		icon={BlendIcon}
		label="Background opacity"
		hint={percent(style.background)}
		index={CAPTION_BACKGROUNDS.indexOf(style.background)}
		stops={CAPTION_BACKGROUNDS.map(percent)}
		onchange={(i) => player.setCaptionStyle({ background: CAPTION_BACKGROUNDS[i] })}
	/>
</div>
