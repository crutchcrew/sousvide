<!--
  `Player.ProgressBarPreview`: the frame under the pointer, above the control row, while
  `Player.ProgressBar` is hovered. Sits inside the progress bar.
-->
<script lang="ts">
	import { getPlayerContext, type StoryboardSource } from '../player.state'
	import { storyboardFrame } from '../storyboard-frame'
	import { getProgressBarContext } from './progress-bar-context'

	const player = getPlayerContext()

	/** The frames to preview, and where their sheets load from; null shows none. */
	const storyboard = $derived(player.storyboard)

	const bar = getProgressBarContext()

	// The frame under the pointer; none without a storyboard.
	const frame = $derived(storyboard && bar.hovering ? storyboardFrame(bar.time, storyboard) : null)

	const frameSheet = $derived(frame ? sheetPath(frame.sheet) : undefined)

	/*
	 * Object URLs of the storyboard's sheets fetched so far, by path. Only the hovered position's sheet
	 * is ever asked for.
	 */
	let sheetUrls = $state.raw<Record<string, string>>({})

	const requestedSheets = new Set<string>()

	/** Aborted once the storyboard its sheets belong to is gone. */
	let sheets = new AbortController()

	const sheetUrl = $derived(frameSheet === undefined ? undefined : sheetUrls[frameSheet])

	/*
	 * What the thumbnail draws: the last tile whose sheet had loaded. Crossing into a sheet that is still
	 * loading keeps the previous tile instead of hiding the thumbnail; a fresh hover starts empty, so
	 * nothing stale shows and a slow sheet never flashes an empty box.
	 */
	let shown = $state.raw<{ url: string; x: number; y: number } | null>(null)

	/* Not reactive: only what the last run saw matters. */
	let wasHovering = false

	let lastStoryboard: StoryboardSource | null = null

	// A fresh hover, or a new storyboard, starts empty.
	$effect.pre(() => {
		const { hovering } = bar

		if ((hovering && !wasHovering) || storyboard !== lastStoryboard) {
			shown = null
		}

		wasHovering = hovering
		lastStoryboard = storyboard
	})

	$effect(() => {
		if (frame && sheetUrl !== undefined) {
			shown = { url: sheetUrl, x: frame.x, y: frame.y }
		}
	})

	/* The document names the sheet route as a template, so the path is never built here. */
	function sheetPath(sheet: number): string {
		return storyboard?.sheetUrl.replace('{sheet}', `${sheet}`) ?? ''
	}

	// `<img>` and CSS cannot send the ticket header, so the sheet is fetched and shown from an object URL.
	async function loadSheet(sheet: string) {
		const { signal } = sheets
		requestedSheets.add(sheet)

		try {
			const response = await fetch(sheet, { headers: player.requestHeaders(), signal })

			if (!response.ok) {
				throw new Error(`storyboard sheet ${sheet}: ${response.status}`)
			}

			const blob = await response.blob()

			if (!signal.aborted) {
				sheetUrls = { ...sheetUrls, [sheet]: URL.createObjectURL(blob) }
			}
		} catch {
			// A later hover over this sheet asks again. Another storyboard has a set of its own.
			if (!signal.aborted) {
				requestedSheets.delete(sheet)
			}
		}
	}

	// Lets go of a storyboard's sheets when another one takes its place, and with the player. Before the
	// effect below, which asks for the new one's.
	$effect(() => {
		// oxlint-disable-next-line eslint/no-unused-expressions -- Read to rerun the effect for a new storyboard.
		storyboard

		return () => {
			sheets.abort()
			sheets = new AbortController()
			requestedSheets.clear()

			for (const url of Object.values(sheetUrls)) {
				URL.revokeObjectURL(url)
			}

			sheetUrls = {}
		}
	})

	$effect(() => {
		if (frameSheet !== undefined && !requestedSheets.has(frameSheet)) {
			loadSheet(frameSheet).catch(() => null)
		}
	})
</script>

<!-- The thumbnail of the hovered moment, above the control row (clear of the pill below the bar): a tile of the sprite sheet, centered on the pointer and held inside the player. -->
{#if storyboard}
	<div
		aria-hidden="true"
		class={[
			'pointer-events-none absolute bottom-[calc(100%+50px+var(--lift,0px))] left-[clamp(var(--half),var(--at),calc(100%-var(--half)))] -translate-x-1/2 rounded-lg bg-media-tooltip p-0.5 opacity-0 transition-opacity duration-tooltip ease-[ease] motion-reduce:transition-none',
			shown !== null && 'group-data-hover/seek:opacity-100',
		]}
		style:--at="{bar.at}%"
		style:--half="{storyboard.width / 2 + 2}px"
	>
		<div
			class="h-(--height) w-(--width) rounded-md bg-(image:--sheet) bg-position-(--tile) bg-no-repeat"
			style:--width="{storyboard.width}px"
			style:--height="{storyboard.height}px"
			style:--sheet={shown === null ? undefined : `url(${shown.url})`}
			style:--tile={shown === null
				? undefined
				: `${-shown.x * storyboard.width}px ${-shown.y * storyboard.height}px`}
		></div>
	</div>
{/if}
