<!--
  `Player.Settings`: the gear in the control row and the menu it opens, which holds its children
  (`Player.SettingsQuality`, `Player.SettingsSpeed`, … and the page's `Player.SettingsItem` rows).
-->
<script lang="ts">
	import { SettingsIcon } from '@lucide/svelte'
	import { Menu, MenuContent, MenuTrigger } from '@sousvide/ui/menu'
	import type { Snippet } from 'svelte'
	import { MediaQuery } from 'svelte/reactivity'

	import { getControlsContext } from '../controls/controls-context'
	import QualityBadge from '../controls/quality-badge.svelte'
	import { getPlayerContext } from '../player.state'

	let { children }: { children?: Snippet } = $props()

	const player = getPlayerContext()

	/* Inside `Player.Controls` the panel pins to the player's edge (the canvas puts it 12px in, 10px above the bar) instead of the gear. */
	const controls = getControlsContext()

	const anchor = $derived(controls?.anchor ?? null)

	let open = $state(false)

	// Before render, so `controlsHidden` never sees a stale closed menu and drops pointers for a frame.
	$effect.pre(() => {
		player.setMenuOpen(open)

		return () => player.setMenuOpen(false)
	})

	/* A narrow touch screen gets a bottom sheet, since the popover would shrink to the picture's height. A phone turned
	 * sideways is wide but short, so there the sheet follows into fullscreen, where the popover has even less room. */
	const narrowTouch = new MediaQuery('(max-width: 639px) and (pointer: coarse)')

	const shortTouch = new MediaQuery('(max-height: 639px) and (pointer: coarse)')

	const layout = $derived(
		narrowTouch.current || ((player.fullscreen || player.inPageFullscreen) && shortTouch.current)
			? 'sheet'
			: 'popover',
	)
</script>

<!-- A click on the video with the settings open only closes them, without also pausing it. -->
<Menu bind:open swallowOutsideClick>
	<MenuTrigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				aria-label="Settings"
				class="relative inline-flex size-9 items-center justify-center rounded-full outline-none hover:bg-on-media/15 focus-visible:ring-2 focus-visible:ring-on-media pointer-coarse:before:absolute pointer-coarse:before:-inset-1"
			>
				<SettingsIcon class="size-5" />
				<QualityBadge />
			</button>
		{/snippet}
	</MenuTrigger>
	<!-- The menu sits over the video, so it is always dark, whatever the page's scheme. -->
	<MenuContent
		side="top"
		align="end"
		sideOffset={anchor ? 10 : 4}
		{anchor}
		label="Settings"
		{layout}
		class={[
			'text-foreground scheme-dark',
			layout === 'popover' &&
				'max-h-[min(var(--max-h),var(--menu-cap,100vh))] w-80 max-w-[calc(100vw-1rem)] rounded-xl p-1.5',
		]}
		contentClass="flex flex-col gap-0.5"
	>
		{@render children?.()}
	</MenuContent>
</Menu>
