<script lang="ts">
	import { AvatarPreview } from '@sousvide/ui/avatar'

	import type { ChatMessage } from '../shared/chat'

	interface Props {
		message: ChatMessage
	}

	const { message }: Props = $props()
</script>

<!-- Interpolated text only, never `{@html}`: the message is untrusted. The tags touch so no whitespace is added around the runs. -->
<li
	data-paid={message.amount === null ? undefined : ''}
	class="flex gap-2 px-3 py-1 text-body data-paid:mx-1.5 data-paid:my-1 data-paid:rounded-xl data-paid:bg-hover data-paid:px-1.5 data-paid:py-2"
>
	<AvatarPreview
		name={message.author.name}
		seed="{message.author.channelId}|{message.author.name}"
		src={message.author.avatarUrl}
		size="xs"
		class="size-6 shrink-0"
	/>
	<p class="min-w-0 flex-1 wrap-anywhere">
		<span class="mr-1 font-semibold text-muted-foreground">{message.author.name}</span>
		{#if message.amount !== null}
			<span
				class="mr-1 rounded-full bg-foreground px-2 py-px font-semibold text-background tabular-nums"
			>
				{message.amount}
			</span>
		{/if}
		<span>
			{#each message.runs as run, index (index)}{#if run.emojiUrl === undefined}{run.text}{:else}<img
						src={run.emojiUrl}
						alt={run.text}
						title={run.text}
						width="20"
						height="20"
						loading="lazy"
						decoding="async"
						class="mx-0.5 inline-block size-5 align-text-bottom"
					/>{/if}{/each}
		</span>
	</p>
</li>
