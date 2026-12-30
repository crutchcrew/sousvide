<!--
  `Player.ProgressBar`: the seek bar on the control bar's top edge. It draws the segments that
  `Player.ProgressBarSegment` declares anywhere in the player; its children (a preview, segments) sit
  inside it. A station has nothing to seek, so it shows none.
-->
<script lang="ts">
	import { formatDuration, formatSpokenDuration } from '@sousvide/ui/format'
	import type { Snippet } from 'svelte'

	import { getPlayerContext } from '../player.state'
	import { layoutSeekBar, pieceTitle } from '../seek-bar-layout'
	import { setProgressBarContext } from './progress-bar-context'

	let {
		seekHover = false,
		segmentsOnHover = false,
		children,
	}: {
		seekHover?: boolean
		/** Keep the marked ranges off the bar until it is hovered, focused or dragged. */
		segmentsOnHover?: boolean
		children?: Snippet
	} = $props()

	const player = getPlayerContext()

	const enabled = $derived(player.playable && player.canSeek)

	// VOD spans [0, duration]; live spans the engine's moving window.
	const min = $derived(player.live ? player.seekRange.start : 0)

	const max = $derived(player.seekRange.end)

	const span = $derived(Math.max(max - min, 0.001))

	// Where a time sits along the bar, as a percentage of its width.
	function percent(time: number) {
		return Math.min(100, Math.max(0, ((time - min) / span) * 100))
	}

	// Where the pointer is over the bar, as a percentage of its width.
	let hover = $state(0)

	let hovering = $state(false)

	// A drag keeps the bar revealed after the pointer leaves it, and touch has no hover at all.
	let dragging = $state(false)

	// The kit's static hover preview uses 10%; actual hover follows the pointer.
	const hoverAt = $derived(hovering ? hover : 10)

	const labelAt = $derived(hovering || seekHover ? hoverAt : percent(player.currentTime))

	const labelTime = $derived(min + (labelAt / 100) * span)

	// A live bar is a moving window: what was declared for the video's times has no place on it.
	const segments = $derived(player.live ? [] : player.segments)

	// Chapters are the segments without a color, in order.
	const chapters = $derived(
		segments
			.filter(({ color }) => color === undefined)
			.map(({ start, label }) => ({ start, title: label ?? '' }))
			.toSorted((a, b) => a.start - b.start),
	)

	// Marked ranges become chapters of their own and swallow the native boundaries they cover.
	const layout = $derived(
		layoutSeekBar({
			duration: max,
			chapters,
			segments: segments.filter(({ start, end, color }) => color !== undefined && start < end),
		}),
	)

	// Marked points (a SponsorBlock highlight) are ticks rather than ranges.
	const points = $derived(
		segments.filter(({ start, end, color }) => color !== undefined && start === end),
	)

	/*
	 * With "segments only on hover" the bar shows its chapters alone until it is hovered, focused or
	 * dragged, so the dividers of the segment-free layout fade out as the segment layout fades in.
	 * Touch has no hover, so on a coarse pointer the segments show whenever the bar does, which is
	 * whenever the controls do.
	 */
	const chapterGaps = $derived(
		segmentsOnHover ? layoutSeekBar({ duration: max, chapters, segments: [] }).gaps : [],
	)

	const reveal =
		'opacity-0 transition-opacity duration-hover group-has-focus-visible/seek:opacity-100 group-data-dragging/seek:opacity-100 group-data-hover/seek:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none'

	const conceal =
		'transition-opacity duration-hover group-has-focus-visible/seek:opacity-0 group-data-dragging/seek:opacity-0 group-data-hover/seek:opacity-0 pointer-coarse:opacity-0 motion-reduce:transition-none'

	// The title under the pointer; VODs only, so live never shows one.
	const hoverTitle = $derived(
		player.live
			? undefined
			: pieceTitle({ ...layout, peak: player.heatmap?.peak ?? null }, chapters, labelTime),
	)

	// Live shows how far behind the edge the pointer is; a video shows the time itself.
	function offsetLabel(time: number, format = formatDuration) {
		const behind = max - time

		return behind < 1 ? 'Live' : `-${format(behind)}`
	}

	function spoken(seconds: number) {
		return formatSpokenDuration(seconds, player.locale)
	}

	const label = $derived(player.live ? offsetLabel(labelTime) : formatDuration(labelTime))

	// Screen readers get the playhead's offset from the edge on live, the absolute time on a video.
	function playheadLabel() {
		if (!player.live) {
			return spoken(player.currentTime)
		}

		return player.atLiveEdge ? 'Live' : offsetLabel(player.currentTime, spoken)
	}

	const valueText = $derived(playheadLabel())

	setProgressBarContext({
		get at() {
			return labelAt
		},
		get time() {
			return labelTime
		},
		get hovering() {
			return enabled && hovering && !player.live
		},
	})

	// Rendered width of the pill: it is clamped by half of it so the whole label stays inside the player.
	let pillWidth = $state(0)
</script>

<svelte:window onpointerup={() => (dragging = false)} onpointercancel={() => (dragging = false)} />

{#if !player.station}
	<div
		data-dragging={dragging ? '' : undefined}
		data-hover={enabled && (hovering || seekHover) ? '' : undefined}
		class="group/seek absolute inset-x-0 bottom-[var(--rest,0px)] z-20 h-[3px]"
		onpointermove={(event) => {
			const { left, width } = event.currentTarget.getBoundingClientRect()
			hover = Math.min(100, Math.max(0, ((event.clientX - left) / width) * 100))
		}}
		onpointerenter={(event) => {
			const { left, width } = event.currentTarget.getBoundingClientRect()
			hover = Math.min(100, Math.max(0, ((event.clientX - left) / width) * 100))
			hovering = true
		}}
		onpointerdown={() => {
			dragging = true
		}}
		onpointerleave={() => {
			hovering = false
			hover = 0
		}}
		role="presentation"
	>
		<!-- The pill stays within the player edges, below the downward-growing track. -->
		<span
			aria-hidden="true"
			class="pointer-events-none absolute top-4 left-[clamp(var(--half),var(--at),calc(100%-var(--half)))] -translate-x-1/2 rounded-lg bg-media-tooltip px-2 py-1 whitespace-nowrap text-media-tooltip text-on-media tabular-nums opacity-0 transition-opacity duration-tooltip ease-[ease] group-has-focus-visible/seek:opacity-100 group-data-hover/seek:opacity-100 motion-reduce:transition-none"
			style:--at="{labelAt}%"
			style:--half="{pillWidth / 2}px"
			bind:clientWidth={pillWidth}
		>
			{#if hoverTitle}
				<span class="block max-w-60 truncate text-center">{hoverTitle}</span>
			{/if}
			<span class="block text-center">{label}</span>
		</span>
		{@render children?.()}
		<!-- Track: buffered ranges, SponsorBlock segments under the played part, the played part, then the gaps between chapters and segments on top. -->
		<div
			class="pointer-events-none absolute inset-x-0 top-0 h-[3px] overflow-hidden bg-on-media/20 transition-[height] duration-hover ease-interaction group-has-focus-visible/seek:h-[5px] group-data-hover/seek:h-[5px] motion-reduce:transition-none"
		>
			{#each player.buffered as range (range.start)}
				<div
					class="absolute inset-y-0 left-(--from) w-(--width) bg-on-media/40"
					style:--from="{percent(range.start)}%"
					style:--width="{percent(range.end) - percent(range.start)}%"
				></div>
			{/each}
			<!-- Marked runs lie under the played part, so only the unwatched part of a run shows the tint; joins are cut by the gaps below. -->
			{#each layout.runs as run (run.start)}
				<div
					aria-hidden="true"
					class={[
						'absolute inset-y-0 left-(--from) w-(--width) rounded-full bg-(--color)',
						segmentsOnHover && reveal,
					]}
					style:--from="{percent(run.start)}%"
					style:--width="{percent(run.end) - percent(run.start)}%"
					style:--color={run.color}
				></div>
			{/each}
			<div
				class="absolute inset-y-0 left-0 w-[calc(var(--fill)*1%)] rounded-r-full bg-watched-fill"
				style:--fill={percent(player.currentTime)}
			></div>
			{#each chapterGaps as gap (gap)}
				<div
					aria-hidden="true"
					class={[
						'absolute inset-y-0 left-(--at) w-0.5 -translate-x-1/2 bg-media-tooltip',
						conceal,
					]}
					style:--at="{percent(gap)}%"
				></div>
			{/each}
			{#each layout.gaps as gap (gap)}
				<div
					aria-hidden="true"
					class={[
						'absolute inset-y-0 left-(--at) w-0.5 -translate-x-1/2 bg-media-tooltip',
						segmentsOnHover && reveal,
					]}
					style:--at="{percent(gap)}%"
				></div>
			{/each}
		</div>
		<!-- Highlights are ticks taller than the track, so they sit outside its clipping box. -->
		{#each points as point, index (index)}
			<span
				aria-hidden="true"
				class={[
					'pointer-events-none absolute -top-1 left-(--at) h-[11px] w-[3px] -translate-x-px rounded-full bg-(--color)',
					segmentsOnHover && reveal,
				]}
				style:--at="{percent(point.start)}%"
				style:--color={point.color}
			></span>
		{/each}
		<!-- The thumb comes after the track and the segment tint, so it paints over both; keep it after them. Touch has no hover, so it shows with the controls there. -->
		<span
			aria-hidden="true"
			class="pointer-events-none absolute top-[-3.5px] left-(--played) -ml-1.5 size-3 scale-50 rounded-full bg-watched-edge opacity-0 transition-[opacity,scale] duration-hover [transition-timing-function:ease,var(--ease-interaction)] group-has-focus-visible/seek:scale-100 group-has-focus-visible/seek:opacity-100 group-data-hover/seek:scale-100 group-data-hover/seek:opacity-100 motion-reduce:transition-none pointer-coarse:scale-100 pointer-coarse:opacity-100"
			style:--played="{percent(player.currentTime)}%"
			style:--fill={percent(player.currentTime)}
		></span>
		<input
			type="range"
			data-player-seek
			aria-label="Seek"
			aria-valuetext={valueText}
			{min}
			{max}
			step="any"
			disabled={!enabled}
			value={player.currentTime}
			oninput={(event) => player.seekTo(event.currentTarget.valueAsNumber)}
			class="absolute inset-x-0 -top-1.5 m-0 h-4 w-full cursor-pointer appearance-none bg-transparent outline-none disabled:cursor-default pointer-coarse:-top-2.5 pointer-coarse:h-[30px] pointer-coarse:touch-none slider-thumb:size-0 slider-thumb:appearance-none slider-thumb:border-0 slider-thumb:opacity-0 slider-track:h-4 slider-track:border-0 slider-track:bg-transparent pointer-coarse:slider-track:h-[30px] [&::-moz-range-progress]:bg-transparent"
		/>
	</div>
{/if}
