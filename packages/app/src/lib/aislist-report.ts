import * as v from 'valibot'

/**
 * Where a channel stands with AiSList: `open` can be reported, `reported` was reported from this
 * instance and isn't on the list yet, `listed` is on it.
 */
export type AislistReportState = 'open' | 'reported' | 'listed'

/** The menu item's label; only `open` can be chosen. */
export const REPORT_LABELS: Record<AislistReportState, string> = {
	open: 'Report AI generated channel',
	reported: 'Channel already reported',
	listed: 'Channel is on AiSList',
}

/** What a report is about: a video and its channel, or a channel, whose newest video the server sends along. */
export type AislistReportTarget = { videoId: string } | { channelId: string }

const failure = v.object({ error: v.object({ message: v.string() }) })

/** Reports the channel; `exclude` also marks it "Don't recommend channel". Null, or why it failed. */
export async function sendAislistReport(
	target: AislistReportTarget,
	exclude: boolean,
): Promise<string | null> {
	try {
		const response = await fetch('/api/aislist/reports', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ...target, exclude }),
		})

		if (response.ok) {
			return null
		}

		const body = v.safeParse(failure, await response.json())

		return body.success ? body.output.error.message : 'Could not send the report'
	} catch {
		return 'Could not send the report'
	}
}
