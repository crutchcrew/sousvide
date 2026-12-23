import { jsonRows } from '../json'
import { readSubscriptions } from '../library'
import { streamParts } from '../stream'
import { fileDate, type ExportFile, type ExportRequest } from '../writer'

/** YouTube in NewPipe's list of services. */
export const YOUTUBE_SERVICE = 0

export function channelUrl(channelId: string): string {
	return `https://www.youtube.com/channel/${channelId}`
}

/**
 * Subscriptions as NewPipe and Piped both read them. NewPipe rejects the whole file over a key it
 * doesn't know, so add none.
 *
 * Piped takes any file with the letters `opml` in it for an OPML document, and a channel's name or id
 * can have them. An escaped `o` is the same JSON without them.
 */
export function* subscriptionsJson(userId: string): Generator<string, undefined> {
	yield '{"app_version":"","app_version_int":0,"subscriptions":'

	const channels = readSubscriptions(userId).map(({ channelId, title }) => ({
		service_id: YOUTUBE_SERVICE,
		url: channelUrl(channelId),
		name: title,
	}))

	for (const part of jsonRows(channels)) {
		yield part.replaceAll('opml', String.raw`\u006fpml`)
	}

	yield '}\n'
}

/** The user's subscriptions in the JSON file that NewPipe adds to its own. */
export function writeNewPipeSubscriptions({ userId, now }: ExportRequest): ExportFile {
	return {
		stream: streamParts(subscriptionsJson(userId)),
		fileName: `newpipe-subscriptions-${fileDate(now)}.json`,
		contentType: 'application/json',
	}
}
