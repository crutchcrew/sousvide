<!-- A live stream's chat, or the replay of a past one's. Folded, or in a hidden tab, it asks for nothing. -->
<script lang="ts">
	import { ChevronDownIcon } from '@lucide/svelte'

	import { followPlayhead } from '#/lib/playhead'

	import type { ChatStatus } from './chat-feed'
	import ChatLog from './chat-log.svelte'
	import { LiveChat } from './live-chat'
	import { ReplayChat } from './replay-chat'

	interface Props {
		videoId: string
		/** The first page's cursor. */
		cursor: string
		isReplay: boolean
		strings: {
			title: string
			latest: string
			/** What stands under the title while there are no messages, and below them when something is wrong. */
			status: Record<ChatStatus, string>
		}
	}

	const { videoId, cursor, isReplay, strings }: Props = $props()

	const id = $props.id()

	// The video never changes for one island: another video remounts the page's islands.
	// svelte-ignore state_referenced_locally
	const chat = isReplay ? new ReplayChat({ videoId, cursor }) : new LiveChat({ videoId, cursor })

	let open = $state(true)

	let visible = $state(true)

	function checkVisible() {
		visible = document.visibilityState === 'visible'
	}

	// Before the effect below, so a page opened in a background tab asks for nothing.
	$effect.pre(checkVisible)

	$effect(() => {
		chat.setActive(open && visible)
	})

	$effect(() =>
		chat instanceof ReplayChat
			? followPlayhead((playhead) => {
					if (playhead.videoId === videoId) {
						chat.follow(playhead)
					}
				})
			: undefined,
	)

	$effect(() => () => chat.setActive(false))
</script>

<svelte:document onvisibilitychange={checkVisible} />

<section aria-labelledby="{id}-title" class="rounded-2xl bg-muted">
	<h2 id="{id}-title" class="text-body font-semibold">
		<button
			type="button"
			aria-expanded={open}
			aria-controls="{id}-body"
			class="group flex w-full cursor-pointer items-center rounded-2xl p-3 text-left hover:bg-hover focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none"
			onclick={() => (open = !open)}
		>
			{strings.title}
			<ChevronDownIcon
				class="ml-auto size-5 text-muted-foreground group-aria-expanded:rotate-180"
				aria-hidden="true"
			/>
		</button>
	</h2>
	<div id="{id}-body" hidden={!open}>
		{#if open}
			<ChatLog lines={chat.lines} label={strings.title} latestLabel={strings.latest} />
			<!-- Always there, so the comments under the card stay put. -->
			<p role="status" class="h-9 truncate px-3 text-body text-muted-foreground">
				{chat.status === 'ready' && chat.lines.length > 0 ? '' : strings.status[chat.status]}
			</p>
		{/if}
	</div>
</section>
