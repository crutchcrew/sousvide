<script lang="ts">
	import { ArrowDownIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'

	import type { ChatMessage } from '../shared/chat'
	import ChatLine from './chat-line.svelte'

	interface Props {
		lines: ChatMessage[]
		label: string
		/** On the button back to the newest message. */
		latestLabel: string
	}

	const { lines, label, latestLabel }: Props = $props()

	/** How far from the end still counts as reading the newest message. */
	const SLACK_PX = 32

	let log = $state<HTMLElement>()

	// Until the viewer scrolls up the newest message stays in sight.
	let following = $state(true)

	function toEnd() {
		log?.scrollTo({ top: log.scrollHeight })
	}

	$effect(() => {
		if (lines.length === 0) {
			// Emptying a log that is at its top fires no scroll event.
			following = true
		} else if (following) {
			toEnd()
		}
	})

	function showLatest() {
		// Lines that all fit don't scroll, so there may be no event to say so.
		following = true
		toEnd()
	}

	function onscroll() {
		if (log) {
			following = log.scrollHeight - log.scrollTop - log.clientHeight <= SLACK_PX
		}
	}
</script>

<div class="relative">
	<!-- Focusable, so the keyboard can scroll it. Announcing every message of a busy chat would drown out the video. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		bind:this={log}
		role="log"
		aria-live="off"
		aria-label={label}
		tabindex="0"
		class="h-80 overflow-y-auto overscroll-contain rounded-xl py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring desktop:h-96"
		{onscroll}
	>
		<ul>
			{#each lines as message (message.id)}
				<ChatLine {message} />
			{/each}
		</ul>
	</div>
	{#if !following}
		<Button
			size="sm"
			icon
			class="absolute bottom-2 left-1/2 -translate-x-1/2"
			aria-label={latestLabel}
			onclick={showLatest}
		>
			<ArrowDownIcon class="size-4" aria-hidden="true" />
		</Button>
	{/if}
</div>
