<!--
  The watch page's "More actions" menu: copy the share link or the YouTube link, open the transcript,
  and, signed in, tell the feed to stop recommending the video or its channel, or report the channel
  to AiSList where the instance has that switched on.
-->
<script lang="ts">
	import {
		BanIcon,
		BotIcon,
		EyeOffIcon,
		LinkIcon,
		MoreHorizontalIcon,
		ScrollTextIcon,
		Share2Icon,
	} from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@sousvide/ui/menu'
	import { toast } from '@sousvide/ui/toast'

	import { REPORT_LABELS, type AislistReportState } from '#/lib/aislist-report'
	import { markWithUndo } from '#/lib/feed-marks'
	import type { PluralMessage } from '#/lib/plural'

	import ReportChannelDialog from '#/components/report-channel-dialog.svelte'

	import TranscriptDialog from './transcript-dialog.svelte'

	let {
		videoId,
		title,
		transcriptMatches,
		channelId,
		channelName,
		report,
		shareUrl,
		isAuthenticated,
	}: {
		videoId: string
		/** Null when the watch document has no video part. */
		title: string | null
		/** "2 of 40 lines", for the transcript's search. */
		transcriptMatches: PluralMessage
		channelId: string | null
		channelName: string | null
		/** Null when the channel can't be reported to AiSList from here. */
		report: AislistReportState | null
		/** Path or URL of this video on this site. */
		shareUrl: string
		isAuthenticated: boolean
	} = $props()

	let transcript: { show: () => void } | null = $state(null)

	let reportDialog: { show: () => void } | null = $state(null)

	/* Reported in this visit: the server's answer to the page is older. */
	let sent = $state(false)

	const reportState = $derived(sent ? 'reported' : report)

	/* The menu button: the transcript dialog hands focus back to it, since the menu item that opened it is gone. */
	let trigger: HTMLElement | null = null

	async function copy(text: string) {
		try {
			await navigator.clipboard.writeText(text)
			toast({ message: 'Link copied' })
		} catch {
			toast({ message: 'Could not copy the link' })
		}
	}

	/* The card menu's own fetch and undo toast. The watch page has no card to hide. */
	async function hide(kind: 'video' | 'channel', id: string) {
		await markWithUndo({ list: 'feedback', kind, id }, null)
	}
</script>

<Menu>
	<MenuTrigger>
		{#snippet child({ props })}
			<Button
				variant="secondary"
				icon
				aria-label="More actions"
				class="max-tablet:size-8"
				{...props}
				{@attach (element) => {
					trigger = element
				}}
			>
				<MoreHorizontalIcon aria-hidden="true" class="size-4.5" />
			</Button>
		{/snippet}
	</MenuTrigger>
	<MenuContent align="end" label="More actions" class="w-64">
		<MenuItem onSelect={() => void copy(new URL(shareUrl, location.origin).href)}>
			<Share2Icon />
			Share
		</MenuItem>
		<MenuItem onSelect={() => void copy(`https://www.youtube.com/watch?v=${videoId}`)}>
			<LinkIcon />
			Copy YouTube link
		</MenuItem>
		<MenuItem onSelect={() => transcript?.show()}>
			<ScrollTextIcon />
			Show transcript
		</MenuItem>
		{#if isAuthenticated}
			<MenuSeparator />
			<MenuItem onSelect={() => void hide('video', videoId)}>
				<EyeOffIcon />
				Not interested
			</MenuItem>
			{#if channelId}
				<MenuItem onSelect={() => void hide('channel', channelId)}>
					<BanIcon />
					Don't recommend channel
				</MenuItem>
			{/if}
			{#if reportState}
				<MenuItem disabled={reportState !== 'open'} onSelect={() => reportDialog?.show()}>
					<BotIcon />
					{REPORT_LABELS[reportState]}
				</MenuItem>
			{/if}
		{/if}
	</MenuContent>
</Menu>

<!-- Without scrolling: a transcript timestamp closes the dialog while the player scrolls into view. -->
<TranscriptDialog
	bind:this={transcript}
	{videoId}
	{title}
	matchesMessage={transcriptMatches}
	onclose={() => trigger?.focus({ preventScroll: true })}
/>

{#if report === 'open'}
	<ReportChannelDialog
		bind:this={reportDialog}
		target={{ videoId }}
		{channelName}
		onreported={() => (sent = true)}
		onclose={() => trigger?.focus()}
	/>
{/if}
