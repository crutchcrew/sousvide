<script lang="ts">
	import {
		autoUpdate,
		computePosition,
		flip,
		offset,
		shift,
		size,
		type Placement,
	} from '@floating-ui/dom'
	import { ChevronLeftIcon } from '@lucide/svelte'
	import { tick, type Snippet } from 'svelte'
	import type { ClassValue } from 'svelte/elements'

	import MenuItem from './menu-item.svelte'
	import MenuSeparator from './menu-separator.svelte'
	import { getMenu } from './menu-state.svelte'

	let {
		side = 'bottom',
		align = 'start',
		sideOffset = 4,
		anchor,
		tint,
		label,
		role = 'menu',
		layout = 'popover',
		class: className,
		contentClass,
		children,
	}: {
		/** `sheet` pins the menu to the bottom of the viewport (a phone's presentation). */
		layout?: 'popover' | 'sheet'
		side?: 'top' | 'bottom'
		align?: 'start' | 'end'
		sideOffset?: number
		/** Positions the menu against this element instead of the `MenuTrigger`. */
		anchor?: HTMLElement | null
		/** The anchoring card's sampled colour (`r g b`): the rows take its tint on hover instead of the neutral fill. */
		tint?: string | null
		label?: string | null
		/** `group` for a panel of embedded controls (a toggle group) rather than menu items. */
		role?: 'menu' | 'group'
		class?: ClassValue
		/** Classes for the scrollable root and drill-down contents. */
		contentClass?: string
		children: Snippet
	} = $props()

	const menu = getMenu()

	const view = $derived(menu.view)

	const id = $props.id()

	/* Rows read the layout from the menu to pick their size. */
	$effect.pre(() => {
		menu.layout = layout
	})

	let drag = $state(0)

	let startY = $state<number | null>(null)

	/* A downward drag on the handle past this far closes the sheet. */
	const DISMISS_DISTANCE = 60

	function onHandleDown(event: PointerEvent & { currentTarget: HTMLElement }) {
		startY = event.clientY
		event.currentTarget.setPointerCapture(event.pointerId)
	}

	function onHandleMove(event: PointerEvent) {
		if (startY !== null) {
			drag = Math.max(0, event.clientY - startY)
		}
	}

	function onHandleUp() {
		if (startY === null) {
			return
		}

		startY = null

		if (drag > DISMISS_DISTANCE) {
			menu.close()
		} else {
			drag = 0
		}
	}

	$effect(() => {
		menu.anchor = anchor ?? null
	})

	/* How far the panel is tilted at the start, and how wide its far edge is then, as a fraction of the hinge edge. */
	const TILT = 12

	const FAR_WIDTH = 0.93

	/* A barely-there zoom from the hinge axis on top of the rotation. */
	const ZOOM = 0.97

	/* How far the hinge axis sits off the panel, beyond the edge touching the anchor, as a fraction of the panel's height. */
	const AXIS = 0.25

	/* The popover swings about an axis above the edge facing its anchor (below it once flip() turns the side over), on the aligned side. */
	function setOrigin(placement: Placement) {
		const { panel } = menu

		if (!panel) {
			return
		}

		const [placedSide, placedAlign] = placement.split('-')
		const right = placedAlign === 'end'
		const bottom = placedSide === 'top'

		panel.style.setProperty(
			'--origin',
			`${right ? 'right' : 'left'} ${bottom ? 100 + AXIS * 100 : -AXIS * 100}%`,
		)

		/* A page hinged on an axis above the edge touching its anchor, tilted away: the far edge tips back (towards the viewer's far side, so the sign flips with the hinge) and, with the vanishing point on the axis, narrows towards the anchor. The distance follows the far edge's reach from the axis, so short and tall menus read alike. */
		const tip = Math.sin((TILT * Math.PI) / 180) * panel.offsetHeight * (1 + AXIS)

		panel.style.setProperty(
			'--turn-from',
			tip > 0
				? `perspective(${Math.round((tip * FAR_WIDTH) / (1 - FAR_WIDTH))}px) rotateX(${bottom ? TILT : -TILT}deg) scale(${ZOOM})`
				: 'none',
		)
	}

	/* Keeps the rows mounted while the panel fades out, so it doesn't shrink to an empty box before it disappears. */
	let closing = $state(false)

	let wasOpen = false

	$effect.pre(() => {
		const { open } = menu
		const { panel } = menu
		const hiding = wasOpen && !open

		wasOpen = open

		if (!hiding || !panel) {
			closing = false

			return
		}

		let stale = false
		closing = true

		/* After the hide effect below has run, so the exit transition exists to wait for. */
		// oxlint-disable-next-line eslint/no-void
		void tick()
			.then(() => Promise.allSettled(panel.getAnimations().map(({ finished }) => finished)))
			.then(() => {
				if (!stale) {
					closing = false
				}
			})

		return () => {
			stale = true
		}
	})

	// Show in the top layer (above a fullscreen element) and keep it next to its anchor.
	$effect(() => {
		const { panel } = menu
		const reference = menu.anchorEl

		if (!menu.open || !panel || !reference) {
			return
		}

		// A sheet sits at the bottom of the viewport, not against its anchor.
		if (layout === 'sheet') {
			panel.showPopover()

			// oxlint-disable-next-line eslint/no-void
			void tick().then(() => (menu.keyboard ? menu.focusInitial() : panel.focus()))

			return () => {
				panel.hidePopover()
				// Keep the dragged offset until the panel is hidden, so closing slides on from where it was released.
				drag = 0
				// A drag cut short by Esc or a choice must not carry into the next open.
				startY = null
			}
		}

		/*
		 * The panel is shown only once its first placement is known: the opening transition starts from the
		 * shape set by then, which depends on the side flip() picks and on the panel's size, and a transition
		 * keeps the start it was given. Until then it is laid out, off the transitions, but never painted.
		 */
		let shown = false
		let stale = false

		// oxlint-disable-next-line eslint/func-style
		const place = () => {
			const first = !shown

			if (first) {
				panel.style.transition = 'none'
				panel.style.display = 'flex'
			}

			// oxlint-disable-next-line eslint/no-void
			void computePosition(reference, panel, {
				strategy: 'fixed',
				placement: `${side}-${align}`,
				middleware: [
					offset(sideOffset),
					flip(),
					shift({ padding: 8 }),
					size({
						padding: 8,
						apply: ({ availableHeight, availableWidth }) => {
							panel.style.setProperty('--max-h', `${availableHeight}px`)
							panel.style.setProperty('--max-w', `${availableWidth}px`)
						},
					}),
				],
			}).then(({ x, y, placement }) => {
				if (stale) {
					return
				}

				panel.style.setProperty('--x', `${x}px`)
				panel.style.setProperty('--y', `${y}px`)
				setOrigin(placement)

				if (first) {
					shown = true
					panel.style.display = ''
					// Flush the hide while transitions are off, so none of it is animated.
					panel.getBoundingClientRect()
					panel.style.transition = ''
					panel.showPopover()
					// oxlint-disable-next-line eslint/no-void
					void tick().then(() => (menu.keyboard ? menu.focusInitial() : panel.focus()))
				}
			})
		}

		const stop = autoUpdate(reference, panel, place)

		return () => {
			stale = true
			stop()

			if (!shown) {
				// Closed before the first placement: undo the layout-only state without a transition.
				panel.style.display = ''
				panel.getBoundingClientRect()
				panel.style.transition = ''
			}

			panel.hidePopover()
		}
	})
</script>

<div
	bind:this={menu.panel}
	{id}
	popover="manual"
	{role}
	tabindex="-1"
	aria-label={label ?? undefined}
	data-slot="menu-content"
	onkeydown={menu.onKeydown}
	data-tint={tint ? '' : undefined}
	style:--drag={`${drag}px`}
	style:--tint={tint || undefined}
	data-layout={layout}
	data-dragging={startY === null ? undefined : ''}
	class={['menu-content', className]}
>
	{#if menu.open || closing}
		{#if layout === 'sheet'}
			<div
				data-slot="menu-handle"
				aria-hidden="true"
				class="handle"
				onpointerdown={onHandleDown}
				onpointermove={onHandleMove}
				onpointerup={onHandleUp}
				onpointercancel={onHandleUp}
			>
				<span></span>
			</div>
		{/if}
		{#if menu.path.length}
			<div class="back">
				<MenuItem keepOpen class="font-medium" onSelect={() => void menu.back()}>
					<ChevronLeftIcon aria-hidden="true" />
					<span class="truncate">{view?.title}</span>
				</MenuItem>
				<MenuSeparator />
			</div>
		{/if}
		<div class={['scroller', contentClass]}>
			{#if view}
				{@render view.children()}
			{:else if !menu.path.length}
				{@render children()}
			{/if}
		</div>
	{/if}
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.menu-content {
			box-sizing: border-box;
			flex-direction: column;
			min-width: 0;
			margin: 0;
			overflow: hidden;
			border: var(--surface-raised-edge-width) solid var(--surface-raised-edge);
			background: var(--surface-raised);
			color: var(--foreground);
			box-shadow: var(--panel-lift);
			outline: none;

			&:popover-open {
				display: flex;
			}

			/* Rows on a tinted card take its tint instead of the neutral fills. */
			&[data-tint] {
				--menu-item-hover: --theme(--color-hover-tint);
				--menu-item-pressed: --theme(--color-hover-tint-strong);
			}
		}

		/*
		 * The popover swings into place like a page turned about a hinge above the edge touching its
		 * anchor (`--turn-from` and `--origin` are set while placing it). The fade finishes well before
		 * the turn on the way in; on the way out it waits and fades in the last stretch, so the page
		 * swings away fully visible. Durations and delays list the transitioned properties in order.
		 */
		.menu-content[data-layout='popover'] {
			inset: auto;
			top: var(--y);
			left: var(--x);
			width: calc(var(--spacing) * 70);
			max-width: var(--max-w);
			max-height: var(--max-h);
			padding: calc(var(--spacing) * 1.5);
			border-radius: var(--radius-xl);
			transform-origin: var(--origin);
			transform: var(--turn-from);
			opacity: 0;
			transition-property: opacity, transform, display, overlay;
			transition-behavior: allow-discrete;
			transition-timing-function: var(--ease-in);
			transition-delay: calc(var(--duration-exit) - var(--duration-fade-out)), 0s, 0s, 0s;
			transition-duration:
				var(--duration-fade-out), var(--duration-exit), var(--duration-exit), var(--duration-exit);

			&:popover-open {
				transform: none;
				opacity: 1;
				transition-timing-function: var(--ease-spring);
				transition-delay: 0s;
				transition-duration:
					var(--duration-fade), var(--duration-turn), var(--duration-turn), var(--duration-turn);

				@starting-style {
					transform: var(--turn-from);
					opacity: 0;
				}
			}
		}

		/* The sheet is pinned to the bottom of the viewport, slides up from below and follows a drag on the handle. */
		.menu-content[data-layout='sheet'] {
			inset: auto;
			bottom: 0;
			left: 0;
			width: 100%;
			max-width: none;
			max-height: 70dvh;
			padding: 0 calc(var(--spacing) * 1.5)
				max(calc(var(--spacing) * 1.5), env(safe-area-inset-bottom));
			border-radius: var(--radius-2xl) var(--radius-2xl) 0 0;
			translate: 0 100%;
			transition-property: translate, display, overlay;
			transition-behavior: allow-discrete;
			transition-duration: var(--duration-slow);
			transition-timing-function: var(--ease-out);

			&::backdrop {
				background: color-mix(in oklab, var(--scrim) 40%, transparent);
				opacity: 0;
				transition-property: opacity, display, overlay;
				transition-behavior: allow-discrete;
				transition-duration: var(--duration-slow);
			}

			&:popover-open {
				translate: 0 var(--drag, 0px);

				&::backdrop {
					opacity: 1;
				}

				@starting-style {
					translate: 0 100%;

					&::backdrop {
						opacity: 0;
					}
				}
			}
		}

		/* A drag follows the finger, and reduced motion drops the swing and the slide. */
		.menu-content[data-dragging] {
			transition: none;
		}

		@media (prefers-reduced-motion: reduce) {
			.menu-content[data-layout],
			.menu-content[data-layout]::backdrop {
				transition: none;
			}
		}

		.handle {
			display: flex;
			flex-shrink: 0;
			align-items: center;
			justify-content: center;
			height: calc(var(--spacing) * 7);
			cursor: grab;
			touch-action: none;

			& > span {
				width: calc(var(--spacing) * 9);
				height: calc(var(--spacing) * 1);
				border-radius: calc(infinity * 1px);
				background: color-mix(in oklab, var(--foreground) 25%, transparent);
			}
		}

		.back {
			flex-shrink: 0;
		}

		.scroller {
			min-width: 0;
			min-height: 0;
			overflow-x: hidden;
			overflow-y: auto;
			overscroll-behavior: contain;
		}
	}
</style>
