import { escapeHtml } from '#/lib/linkify'

export interface AtomEntry {
	id: string
	channelId: string
	title: string
	author: string
	/** Epoch seconds. */
	published: number
	views: number
}

/* Src/invidious/helpers/serialized_yt_data.cr SearchVideo#to_xml at UPSTREAM.sha: descriptions and lengths are unknown for feed entries. */
function entryXml(entry: AtomEntry, origin: string, query: URLSearchParams): string {
	const params = new URLSearchParams(query)
	params.set('v', entry.id)

	const watch = escapeHtml(`${origin}/watch?${params.toString()}`)
	const thumbnail = escapeHtml(`${origin}/vi/${entry.id}/mqdefault.jpg`)
	const channel = escapeHtml(`${origin}/channel/${entry.channelId}`)
	const title = escapeHtml(entry.title)
	const author = escapeHtml(entry.author)

	return `  <entry>
    <id>yt:video:${escapeHtml(entry.id)}</id>
    <yt:videoId>${escapeHtml(entry.id)}</yt:videoId>
    <yt:channelId>${escapeHtml(entry.channelId)}</yt:channelId>
    <title>${title}</title>
    <link rel="alternate" href="${watch}"/>
    <author>
      <name>${author}</name>
      <uri>${channel}</uri>
    </author>
    <content type="xhtml">
      <div xmlns="http://www.w3.org/1999/xhtml">
        <a href="${watch}">
          <img src="${thumbnail}"/>
        </a>
        <p style="word-break:break-word;white-space:pre-wrap"></p>
      </div>
    </content>
    <published>${atomDate(entry.published)}</published>
    <media:group>
      <media:title>${title}</media:title>
      <media:thumbnail url="${thumbnail}" width="320" height="180"/>
      <media:description></media:description>
    </media:group>
    <media:community>
      <media:statistics views="${entry.views}"/>
    </media:community>
  </entry>`
}

/* Upstream prints `%Y-%m-%dT%H:%M:%S%:z`, which for UTC is a +00:00 offset rather than a Z. */
function atomDate(epochSeconds: number): string {
	return new Date(epochSeconds * 1000).toISOString().replace(/\.\d{3}Z$/u, '+00:00')
}

export function atomFeed(options: {
	/** The feed's own URL path and query. */
	self: string
	origin: string
	id: string
	idElement: { name: string; value: string }
	title: string
	alternate: string
	author: { name: string; uri: string | null }
	entries: AtomEntry[]
	/** Upstream's `params` query string, carried onto every watch link. */
	query: URLSearchParams
}): string {
	const self = escapeHtml(`${options.origin}${options.self}`)

	const authorUri =
		options.author.uri === null ? '' : `\n    <uri>${escapeHtml(options.author.uri)}</uri>`

	return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom" xml:lang="en-US">
  <link rel="self" href="${self}"/>
  <id>${escapeHtml(options.id)}</id>
  <${options.idElement.name}>${escapeHtml(options.idElement.value)}</${options.idElement.name}>
  <title>${escapeHtml(options.title)}</title>
  <link rel="alternate" href="${escapeHtml(options.alternate)}"/>
  <author>
    <name>${escapeHtml(options.author.name)}</name>${authorUri}
  </author>
${options.entries.map((entry) => entryXml(entry, options.origin, options.query)).join('\n')}
</feed>
`
}

export function atomResponse(body: string, status = 200): Response {
	return new Response(body, {
		status,
		headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
	})
}

/* Upstream error_atom: a bare <error> element with the message. */
export function atomError(message: string, status: number): Response {
	return atomResponse(`<error>${escapeHtml(message)}</error>`, status)
}
