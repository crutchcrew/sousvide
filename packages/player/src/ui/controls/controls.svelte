<!--
  `Player.Controls`: the bar along the bottom of the player, which hides while playback runs idle. Its
  children make up the row, in order; `Player.ProgressBar` sits on the bar's top edge wherever it is
  declared.
-->
<script lang="ts">
	import type { Snippet } from 'svelte'

	import { getPlayerContext } from '../player.state'
	import { setControlsContext } from './controls-context'

	let { children }: { children?: Snippet } = $props()

	const player = getPlayerContext()

	let menuAnchor = $state<HTMLElement | null>(null)

	setControlsContext({
		get anchor() {
			return menuAnchor
		},
	})

	let bar = $state<HTMLElement | null>(null)

	/* The panel stays above the bar and scrolls inside the picture, as the canvas does on a short phone player. */
	let menuCap = $state<number | null>(null)

	function measure(picture: HTMLElement) {
		menuCap = picture.clientHeight - 55
	}

	$effect(() => {
		const picture = bar?.parentElement

		if (!player.menuOpen || !picture) {
			menuCap = null

			return
		}

		/* Follow the picture's height while the menu is open (rotation, resize, fullscreen). */
		measure(picture)
		const observer = new ResizeObserver(() => measure(picture))
		observer.observe(picture)

		return () => observer.disconnect()
	})

	// Hidden, seek bar included, only while playing and idle; an open menu or keyboard focus keeps it up.
	const hidden = $derived(player.controlsHidden)
</script>

<div
	bind:this={bar}
	data-idle={hidden}
	style:--menu-cap={menuCap === null
		? undefined
		: `calc(${menuCap}px - var(--lift, 0px) - var(--rest, 0px))`}
	class="absolute inset-x-0 bottom-0 z-20 pb-(--strip) text-on-media transition-opacity duration-normal has-focus-visible:opacity-100 data-[idle=true]:pointer-events-none data-[idle=true]:cursor-none data-[idle=true]:opacity-0 data-[idle=true]:has-focus-visible:pointer-events-auto motion-reduce:transition-none"
>
	<span
		bind:this={menuAnchor}
		aria-hidden="true"
		class={[
			'pointer-events-none absolute size-0',
			// In-page fullscreen keeps the menu clear of the notch; --lift and --rest (which covers the home indicator) raise it with the touch row.
			player.inPageFullscreen
				? 'right-[max(0.75rem,env(safe-area-inset-right))] bottom-[calc(var(--strip)+var(--lift,0px)+var(--rest,0px)+42px)]'
				: 'right-3 bottom-[calc(var(--strip)+var(--lift,0px)+var(--rest,0px)+42px)]',
		]}
	></span>
	<div
		class={[
			// On touch the row sits --lift higher, and --rest higher still in fullscreen, where the seek track is raised off the screen edge (and the home indicator) by that much. The track rises too, so the gap between row and track stays 6px + --lift.
			'flex flex-col gap-1 bg-linear-to-t from-scrim/80 to-transparent pt-10 pb-[calc(0.375rem+var(--lift,0px)+var(--rest,0px))]',
			// Where the Fullscreen API is missing the root fills the viewport itself, so the bar pads for the notch.
			player.inPageFullscreen
				? 'pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))]'
				: 'px-3',
		]}
	>
		<div class="flex items-center gap-2">
			{@render children?.()}
		</div>
	</div>
</div>
