<!--
  The watch page's transcript dialog. It loads the caption cues from our own server the first time it
  opens (never on page load), lists them with their timestamps and copies the plain text. The language
  select shows only when the video has more than one caption track.
-->
<script lang="ts">
	import { CopyIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@sousvide/ui/dialog'
	import { formatDuration } from '@sousvide/ui/format'
	import { Select } from '@sousvide/ui/select'
	import { toast } from '@sousvide/ui/toast'
	import * as v from 'valibot'

	import { ticketHeaders } from '#/lib/playback-ticket'
	import type { TranscriptCue, TranscriptTrack } from '#/lib/transcript'

	const track = v.object({ languageCode: v.string(), name: v.string(), kind: v.string() })

	const cueSchema = v.object({ startMs: v.number(), durationMs: v.number(), text: v.string() })

	const transcriptResponse = v.object({ tracks: v.array(track), track, cues: v.array(cueSchema) })

	type Status = 'idle' | 'loading' | 'ready' | 'empty' | 'rate-limited' | 'failed'

	let {
		videoId,
		onclose,
	}: {
		videoId: string
		/** Called when the dialog closes, so the opener can take focus back. */
		onclose?: () => void
	} = $props()

	let dialog: HTMLDialogElement | null = $state(null)

	let status = $state<Status>('idle')

	let tracks = $state<TranscriptTrack[]>([])

	/* Index into `tracks`: two tracks can share a language code (manual and auto-generated). */
	let selected = $state('0')

	let cues = $state<TranscriptCue[]>([])

	let controller: AbortController | null = null

	/* YouTube already says "(auto-generated)" in most names; add it when it does not. */
	function label({ name, kind }: TranscriptTrack) {
		return kind === 'asr' && !name.toLowerCase().includes('auto-generated')
			? `${name} (auto-generated)`
			: name
	}

	async function load(wanted?: TranscriptTrack) {
		controller?.abort()

		const current = new AbortController()
		controller = current
		status = 'loading'

		const query = new URLSearchParams()

		if (wanted) {
			query.set('lang', wanted.languageCode)

			if (wanted.kind === 'asr') {
				query.set('kind', 'asr')
			}
		}

		try {
			const reply = await fetch(`/api/watch/${videoId}/transcript?${query}`, {
				signal: current.signal,
				headers: ticketHeaders(),
			})

			if (reply.status === 503) {
				status = 'rate-limited'

				return
			}

			if (!reply.ok) {
				status = reply.status === 404 ? 'empty' : 'failed'

				return
			}

			const body = await reply.json()

			/* A newer load took over while the body was still arriving; its answer is the one to show. */
			if (current.signal.aborted) {
				return
			}

			const parsed = v.parse(transcriptResponse, body)

			;({ tracks, cues } = parsed)
			selected = String(
				parsed.tracks.findIndex(
					(candidate) =>
						candidate.languageCode === parsed.track.languageCode &&
						candidate.kind === parsed.track.kind,
				),
			)
			status = parsed.cues.length === 0 ? 'empty' : 'ready'
		} catch (error) {
			if (!(error instanceof DOMException && error.name === 'AbortError')) {
				status = 'failed'
			}
		}
	}

	/* Called by the opener; the first call starts the load. */
	export function show(): void {
		dialog?.showModal()

		if (status === 'idle') {
			// oxlint-disable-next-line eslint/no-void -- `load` reports its failures in `status`; nothing is left to await.
			void load(tracks[Number(selected)])
		}
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(cues.map((cue) => cue.text).join(' '))
			toast({ message: 'Transcript copied' })
		} catch {
			toast({ message: 'Could not copy the transcript' })
		}
	}
</script>

<Dialog
	bind:ref={dialog}
	size="lg"
	onclose={() => {
		controller?.abort()

		/* An aborted load leaves nothing to show; the next open starts it again. */
		if (status === 'loading') {
			status = 'idle'
		}

		onclose?.()
	}}
>
	<DialogContent class="gap-4">
		<DialogTitle class="leading-6">Transcript</DialogTitle>
		{#if tracks.length > 1}
			<Select
				aria-label="Transcript language"
				bind:value={selected}
				onchange={() => void load(tracks[Number(selected)])}
			>
				{#each tracks as candidate, index (index)}
					<option value={String(index)}>{label(candidate)}</option>
				{/each}
			</Select>
		{/if}
		<div
			data-slot="transcript"
			data-state={status}
			aria-live="polite"
			aria-busy={status === 'loading'}
		>
			{#if status === 'loading' || status === 'idle'}
				<div aria-hidden="true" class="flex flex-col gap-3">
					{#each ['w-3/5', 'w-11/12', 'w-3/4', 'w-5/6', 'w-1/2', 'w-4/5'] as width, index (index)}
						<div class="flex gap-3">
							<div
								class="h-4 w-10 shrink-0 animate-pulse rounded-full bg-skeleton motion-reduce:animate-none"
							></div>
							<div
								class="h-4 animate-pulse rounded-full bg-skeleton motion-reduce:animate-none {width}"
							></div>
						</div>
					{/each}
				</div>
				<span class="sr-only">Loading the transcript</span>
			{:else if status === 'ready'}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -- a scrolling region must take focus so the keyboard can scroll it -->
				<div
					role="region"
					aria-label="Transcript text"
					tabindex="0"
					class="max-h-[min(24rem,50dvh)] overflow-y-auto rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring"
				>
					<ol class="flex flex-col gap-2 pr-2">
						{#each cues as cue, index (index)}
							<li class="flex gap-3 text-body">
								<span class="w-12 shrink-0 text-muted-foreground tabular-nums">
									{formatDuration(Math.floor(cue.startMs / 1000))}
								</span>
								<span class="min-w-0">{cue.text}</span>
							</li>
						{/each}
					</ol>
				</div>
			{:else if status === 'empty'}
				<p class="text-body text-muted-foreground">This video has no transcript.</p>
			{:else}
				<div class="flex flex-col items-start gap-3" role="alert">
					<p class="text-body text-muted-foreground">
						{status === 'rate-limited'
							? 'YouTube is limiting requests. Try again in a minute.'
							: 'Could not load the transcript.'}
					</p>
					<Button variant="secondary" onclick={() => void load(tracks[Number(selected)])}>
						Try again
					</Button>
				</div>
			{/if}
		</div>
		<DialogFooter class="mt-0">
			<Button variant="secondary" onclick={() => dialog?.close()}>Close</Button>
			<Button onclick={copy} disabled={status !== 'ready'}>
				<CopyIcon aria-hidden="true" class="size-4" />
				Copy transcript
			</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
