<script lang="ts">
	import { seekPlayer } from '#/lib/player-seek'

	import type { NativeComment } from '../shared/comments'
	import { commentSegments } from './comment-runs'

	interface Props {
		comment: Pick<NativeComment, 'text' | 'runs'>
		videoId: string
	}

	const { comment, videoId }: Props = $props()

	const id = $props.id()

	const segments = $derived(commentSegments(comment, videoId))

	let expanded = $state(false)

	// Only a body that overflows its 5 lines gets the toggle, and it keeps it once expanded.
	let overflowing = $state(false)

	// A modified click (new tab, new window, download) keeps the link's own behavior.
	function seek(event: MouseEvent, seconds: number) {
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
			return
		}

		event.preventDefault()
		seekPlayer(seconds)
	}

	// The column resizes with the viewport, so the overflow is measured again whenever the box changes.
	function measure(body: HTMLElement) {
		const observer = new ResizeObserver(() => {
			if (!expanded) {
				overflowing = body.scrollHeight > body.clientHeight
			}
		})

		observer.observe(body)

		return () => {
			observer.disconnect()
		}
	}
</script>

<!-- Interpolated text only, never `{@html}`: the body is untrusted. The tags touch so no whitespace is added around the runs. -->
<p
	{id}
	data-state={expanded ? 'expanded' : 'clamped'}
	class="text-body wrap-anywhere whitespace-pre-wrap data-[state=clamped]:line-clamp-5"
	{@attach measure}
>
	{#each segments as segment, index (index)}{#if segment.kind === 'seek'}<a
				href="/watch?v={videoId}&t={segment.seconds}"
				aria-label="Seek to {segment.text}"
				class="font-medium tabular-nums hover:text-muted-foreground"
				onclick={(event) => seek(event, segment.seconds)}
			>
				{segment.text}
			</a>{:else if segment.kind === 'link'}<a
				href={segment.href}
				class="font-medium hover:text-muted-foreground"
				target={segment.external ? '_blank' : undefined}
				rel={segment.external ? 'noopener noreferrer nofollow ugc' : undefined}
			>
				{segment.text}{#if segment.external}<span class="sr-only"> (opens in a new tab)</span>{/if}
			</a>{:else}{segment.text}{/if}{/each}
</p>
{#if overflowing}
	<button
		type="button"
		aria-expanded={expanded}
		aria-controls={id}
		class="inline-flex h-6 cursor-pointer items-center rounded-sm text-control font-semibold text-muted-foreground hover:text-foreground"
		onclick={() => (expanded = !expanded)}
	>
		{expanded ? 'Show less' : 'Read more'}
	</button>
{/if}
