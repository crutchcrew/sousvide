<!--
  What SponsorBlock shows inside the player: the one notice slot above the control bar (a skip or mute
  button, jump to highlight), the exclusive-access badge, and a live region that announces them.
-->
<script lang="ts">
	import { getPlayerContext, Player } from '@sousvide/player'

	import {
		forwardSkipTarget,
		muteButtonText,
		skipButtonText,
		type PreparedSegment,
	} from './sponsorblock-segments'
	import type { SkipResult } from './sponsorblock-skip'

	interface Props {
		prompt: SkipResult['prompt']
		highlight: PreparedSegment | null
		badge: boolean
		onprompt: () => void
		onhighlight: () => void
	}

	let { prompt, highlight, badge, onprompt, onhighlight }: Props = $props()

	const player = getPlayerContext()

	const button =
		'h-10 rounded-full px-4.5 whitespace-nowrap transition-colors duration-hover outline-none hover:bg-on-media/12 focus-visible:ring-2 focus-visible:ring-on-media motion-reduce:transition-none'

	/* The notice, to see whether it holds focus when it goes away. */
	let noticeElement = $state<HTMLElement>()

	/* The settings menu paints over this corner, so the notice stands aside while it is open. */
	const showNotice = $derived(!player.menuOpen && Boolean(prompt || highlight))

	function contentKind(): 'prompt' | 'highlight' | null {
		if (!showNotice) {
			return null
		}

		return prompt ? 'prompt' : 'highlight'
	}

	const kind = $derived(contentKind())

	/* A forward seek (right arrow, a tap on the right) acts like the skip button, but only while that button shows. */
	const skipTo = $derived(kind === 'prompt' ? forwardSkipTarget(prompt) : null)

	/* Not reactive: only what was showing at the last change matters. */
	let shownKind: ReturnType<typeof contentKind> = null

	/* A notice that goes away, or swaps its button, while a button has focus hands focus to the player. */
	$effect.pre(() => {
		const current = kind

		if (current !== shownKind && noticeElement?.contains(document.activeElement)) {
			noticeElement.closest<HTMLElement>('[role="region"]')?.focus({ preventScroll: true })
		}

		shownKind = current
	})
</script>

{#if prompt && skipTo !== null}
	<Player.Skip start={prompt.segment.start} end={skipTo} mode="prompt" />
{/if}

<!-- Announces what the sighted notice shows; the buttons stay outside the live region. -->
<span role="status" class="sr-only">{badge ? 'Exclusive access' : ''}</span>

{#if badge}
	<div
		aria-hidden="true"
		class="pointer-events-none absolute top-3 left-3 z-30 inline-flex h-7 animate-rise-in items-center gap-1.5 rounded-full bg-media-tooltip px-3 text-media-label font-medium text-on-media motion-reduce:animate-none"
	>
		<span class="size-2 rounded-full bg-segment"></span>
		Exclusive access
	</div>
{/if}

{#if showNotice}
	<div
		bind:this={noticeElement}
		class={[
			'absolute z-30 flex animate-rise-in items-center rounded-full bg-media-tooltip text-body font-medium text-on-media motion-reduce:animate-none',
			// In-page fullscreen: keep clear of the notch. --lift and --rest (which covers the home indicator) raise it with the touch row.
			player.inPageFullscreen
				? 'right-[max(0.75rem,env(safe-area-inset-right))] bottom-[calc(var(--strip)+var(--lift,0px)+var(--rest,0px)+52px)] max-w-[calc(100%-1.5rem-env(safe-area-inset-right))]'
				: 'right-3 bottom-[calc(var(--strip)+var(--lift,0px)+var(--rest,0px)+52px)] max-w-[calc(100%-1.5rem)]',
		]}
	>
		{#if prompt}
			<button type="button" data-player-notice class={button} onclick={onprompt}>
				{prompt.segment.action === 'mute'
					? muteButtonText(prompt.segment.category)
					: skipButtonText(prompt.segment.category)}
			</button>
		{:else if highlight}
			<button type="button" data-player-notice class={button} onclick={onhighlight}>
				Jump to highlight
			</button>
		{/if}
	</div>
{/if}
