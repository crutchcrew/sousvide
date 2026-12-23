<!--
  The channel page's "More actions" menu: stop recommending the channel, or report it to AiSList
  where the instance has that switched on. Signed-in viewers only.
-->
<script lang="ts">
	import { BanIcon, BotIcon, MoreHorizontalIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Menu, MenuContent, MenuItem, MenuTrigger } from '@sousvide/ui/menu'

	import { REPORT_LABELS, type AislistReportState } from '#/lib/aislist-report'
	import { markWithUndo } from '#/lib/feed-marks'

	import ReportChannelDialog from '#/components/report-channel-dialog.svelte'

	let {
		channelId,
		channelName,
		report,
	}: {
		channelId: string
		channelName: string | null
		report: AislistReportState | null
	} = $props()

	let reportDialog: { show: () => void } | null = $state(null)

	/* Reported in this visit: the server's answer to the page is older. */
	let sent = $state(false)

	const reportState = $derived(sent ? 'reported' : report)

	/* The dialog hands focus back to the menu button, since the menu item that opened it is gone. */
	let trigger: HTMLElement | null = null
</script>

<Menu>
	<MenuTrigger>
		{#snippet child({ props })}
			<Button
				variant="secondary"
				icon
				aria-label="More actions"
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
		<MenuItem
			onSelect={() => void markWithUndo({ list: 'feedback', kind: 'channel', id: channelId }, null)}
		>
			<BanIcon />
			Don't recommend
		</MenuItem>
		{#if reportState}
			<MenuItem disabled={reportState !== 'open'} onSelect={() => reportDialog?.show()}>
				<BotIcon />
				{REPORT_LABELS[reportState]}
			</MenuItem>
		{/if}
	</MenuContent>
</Menu>

{#if report === 'open'}
	<ReportChannelDialog
		bind:this={reportDialog}
		target={{ channelId }}
		{channelName}
		onreported={() => (sent = true)}
		onclose={() => trigger?.focus()}
	/>
{/if}
