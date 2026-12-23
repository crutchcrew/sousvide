import { chunks } from '#/server/db/chunks'
import { isChannelId } from '#/server/youtube'

import { readSubscriptions } from '../library'
import { streamParts } from '../stream'
import { fileDate, type ExportFile, type ExportRequest } from '../writer'

/** Outlines written at a time. */
const PAGE = 1000

/** What XML 1.0 can't hold, not even escaped. Lone surrogates are replaced before. */
const NOT_XML = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu

const ENTITIES = new Map([
	['&', '&amp;'],
	['<', '&lt;'],
	['>', '&gt;'],
	['"', '&quot;'],
	["'", '&apos;'],
])

/** Text for an attribute. A reader turns line breaks and tabs in one into spaces anyway. */
function attribute(text: string): string {
	return text
		.toWellFormed()
		.replaceAll(NOT_XML, '')
		.replaceAll(/\s+/gu, ' ')
		.trim()
		.replaceAll(/[&<>"']/gu, (character) => ENTITIES.get(character) ?? '')
}

function outline({ channelId, title }: { channelId: string; title: string }): string {
	const name = attribute(title) || channelId

	return `<outline text="${name}" title="${name}" type="rss" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}"/>\n`
}

/*
 * The shape Invidious exports, without an XML declaration or a head, which it, FreeTube, TubeHaus and
 * Piped all read. Invidious fails on a feed without a channel id, so ids are checked.
 */
function* opml(userId: string): Generator<string, undefined> {
	yield '<opml version="1.1"><body><outline text="Subscriptions" title="Subscriptions">\n'

	const channels = readSubscriptions(userId).filter(({ channelId }) => isChannelId(channelId))

	for (const page of chunks(channels, PAGE)) {
		yield page.map((channel) => outline(channel)).join('')
	}

	yield '</outline></body></opml>\n'
}

export function writeOpml({ userId, now }: ExportRequest): ExportFile {
	return {
		stream: streamParts(opml(userId)),
		fileName: `sousvide-subscriptions-${fileDate(now)}.opml`,
		contentType: 'text/x-opml; charset=utf-8',
	}
}
