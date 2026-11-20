/** Commas inside quoted values are data, not attribute boundaries; null when a quote is left open. */
export function parseAttributes(list: string): string[] | null {
	const attributes: string[] = []
	let start = 0
	let quoted = false

	for (let i = 0; i <= list.length; i += 1) {
		if (list[i] === '"') {
			quoted = !quoted
		}

		if (i !== list.length && (list[i] !== ',' || quoted)) {
			continue
		}

		attributes.push(list.slice(start, i))
		start = i + 1
	}

	return quoted ? null : attributes
}

/*
 * The receiver relays no timedtext host, so subtitle playlists could never be fetched, and
 * their URIs fail the allow-list. Captions come from the transcript API instead.
 */
function isCaptionRendition(line: string): boolean {
	if (!line.startsWith('#EXT-X-MEDIA:')) {
		return false
	}

	const attributes = parseAttributes(line.slice(line.indexOf(':') + 1))?.map((attribute) =>
		attribute.trim(),
	)

	return (
		attributes !== undefined &&
		(attributes.includes('TYPE=SUBTITLES') ||
			(attributes.includes('TYPE=CLOSED-CAPTIONS') &&
				attributes.some((attribute) => attribute.startsWith('URI='))))
	)
}

/** A variant may only name a rendition group that exists (RFC 8216 section 4.3.4.2). */
function withoutSubtitleGroup(line: string): string {
	const colon = line.indexOf(':')
	const attributes = parseAttributes(line.slice(colon + 1))

	return attributes === null
		? line
		: `${line.slice(0, colon + 1)}${attributes
				.filter((attribute) => !attribute.trim().startsWith('SUBTITLES='))
				.join(',')}`
}

/** The master's lines without the renditions and group references the receiver cannot use. */
export function masterLines(text: string): string[] {
	return text
		.split('\n')
		.filter((line) => !isCaptionRendition(line))
		.map((line) => (line.startsWith('#EXT-X-STREAM-INF:') ? withoutSubtitleGroup(line) : line))
}
