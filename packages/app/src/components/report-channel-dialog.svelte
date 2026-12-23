<!--
  Confirms reporting a channel to AiSList: what qualifies, condensed from the criteria in AiSList's
  README, and what leaves the server. The watch page's and the channel page's "More actions" menus
  open it.
-->
<script lang="ts">
	import { Button } from '@sousvide/ui/button'
	import { Checkbox } from '@sousvide/ui/checkbox'
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogTitle,
	} from '@sousvide/ui/dialog'
	import { toast } from '@sousvide/ui/toast'

	import { sendAislistReport, type AislistReportTarget } from '#/lib/aislist-report'

	let {
		target,
		channelName,
		onreported,
		onclose,
	}: {
		target: AislistReportTarget
		channelName: string | null
		onreported: () => void
		/** Called when the dialog closes, so the opener can take focus back. */
		onclose?: () => void
	} = $props()

	let dialog: HTMLDialogElement | null = $state(null)

	let exclude = $state(true)

	let sending = $state(false)

	let error = $state<string | null>(null)

	export function show(): void {
		error = null
		dialog?.showModal()
	}

	async function report() {
		sending = true
		error = await sendAislistReport(target, exclude)
		sending = false

		if (error === null) {
			dialog?.close()
			onreported()
			toast({ message: 'Channel reported to AiSList' })
		}
	}
</script>

<Dialog bind:ref={dialog} {onclose}>
	<DialogContent>
		<DialogTitle>Report {channelName ?? 'this channel'} as AI generated?</DialogTitle>
		<DialogDescription>
			<span class="block">
				<strong class="font-semibold text-foreground">Report</strong> channels built on AI-generated voices,
				visuals, scripts or music, or that mass-produce videos with AI and little human creativity.
			</span>
			<span class="mt-2 block">
				<strong class="font-semibold text-foreground">Don't report</strong> channels that use AI occasionally
				or for light editing, or that review, discuss or teach AI.
			</span>
			<span class="mt-2 block">
				This server sends the channel's handle and a link to {'videoId' in target
					? 'this video'
					: 'its newest video'} to AiSList, a public list of AI-generated channels. Volunteers review
				every report. Your name isn't sent.
			</span>
		</DialogDescription>
		<Checkbox class="mt-2" bind:checked={exclude} disabled={sending}>
			Don't recommend this channel to me
		</Checkbox>
		{#if error}
			<p role="alert" class="text-body text-destructive">{error}</p>
		{/if}
		<DialogFooter>
			<Button variant="ghost" type="button" onclick={() => dialog?.close()}>Cancel</Button>
			<Button type="button" disabled={sending} onclick={report}>
				{sending ? 'Reporting…' : 'Report channel'}
			</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
