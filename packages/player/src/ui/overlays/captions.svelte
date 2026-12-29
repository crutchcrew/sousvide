<!-- `Player.Captions`: the caption lines over the picture, which the viewer can drag. -->
<script lang="ts">
	import { captionPlacement, type CaptionStyle } from '../../engine/captions'
	import { captionDrag } from '../caption-drag'
	import { getPlayerContext } from '../player.state'

	const player = getPlayerContext()

	const picture = $derived(player.picture)

	const placement = $derived(captionPlacement(player.captionAnchor))

	const style = $derived(player.captionStyle)

	const COLORS: Record<CaptionStyle['color'], string> = {
		white: 'var(--on-media)',
		yellow: 'var(--media-yellow)',
		cyan: 'var(--media-cyan)',
	}

	const lines = $derived(player.captionLines)

	let dragging = $state(false)
</script>

<!-- Hidden from assistive technology because the audio carries the same content. -->
<div aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-0 bottom-(--strip)">
	<!-- The picture sizes the text and clips cues that grow past an edge after placement. -->
	<div
		class="[container-type:size] absolute overflow-clip"
		style:left="{picture?.left ?? 0}px"
		style:top="{picture?.top ?? 0}px"
		style:width={picture ? `${picture.width}px` : '100%'}
		style:height={picture ? `${picture.height}px` : '100%'}
		style:--bar="{picture?.top ?? 0}px"
	>
		<!-- The 42px control row includes its 36px buttons and 6px below them. The letterbox bar already clears part or all of that space. -->
		<div
			data-player-captions
			data-controls={!player.controlsHidden}
			data-dragging={dragging}
			data-outline={style.background === 0}
			style:--caption-size={style.size / 100}
			style:--caption-color={COLORS[style.color]}
			style:--caption-background="{style.background}%"
			style:left={placement.left}
			style:right={placement.right}
			style:top={placement.top}
			style:bottom={placement.bottom}
			style:translate={placement.translate}
			style:max-width={placement.maxWidth}
			style:align-items={placement.alignItems}
			class={[
				// Larger sizes stop growing where two usual lines, wrapped, would no longer fit a small or portrait picture.
				'absolute flex w-max flex-col gap-0.5 text-[min(var(--caption-size)*max(0.9375rem,4cqh),max(0.9375rem,4.5cqw+4.5cqh))] leading-snug font-medium text-(color:--caption-color)',
				// On a phone's inline portrait picture, long words wrap to more rows than fit above the controls at the usual spacing.
				'@max-[9rem]:leading-[1.125]',
				// Without a background only an outline keeps the text readable on bright frames.
				'data-[outline=true]:[-webkit-text-stroke:0.2em_var(--scrim)] data-[outline=true]:[paint-order:stroke_fill]',
				'cursor-grab touch-none select-none [-webkit-touch-callout:none] data-[controls=false]:data-[dragging=false]:cursor-none data-[dragging=true]:cursor-grabbing',
				'transition-[bottom] duration-fast ease-in-out data-[dragging=true]:transition-none motion-reduce:transition-none',
				// The page's gutter, or less on a narrow picture, whose width the words need.
				'[--caption-gutter:min(var(--gutter),5cqw)]',
				'[--caption-floor:max(var(--spacing-stack-sm),calc(var(--rest,0px)+var(--spacing-stack)-var(--bar)))]',
				'data-[controls=true]:[--caption-floor:calc(var(--lift,0px)+var(--rest,0px)+42px+var(--spacing-stack-sm)-var(--bar))]',
				lines.length > 0 && 'pointer-events-auto',
			]}
			{@attach captionDrag(player, (active) => (dragging = active))}
		>
			{#each lines as line, index (index)}
				<span
					class="max-w-full rounded-sm bg-scrim/(--caption-background) px-1.5 py-0.5 text-center wrap-anywhere"
				>
					{line}
				</span>
			{/each}
		</div>
	</div>
</div>
