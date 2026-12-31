import { hasYoutubeListPrefix, isListId, queueWatchUrl } from './queue'

export interface VideoTarget {
	id: string
	/** Start time in seconds. */
	t?: number
	/** The YouTube playlist the video plays in. */
	list?: string
}

/**
 * Video ids are 64-bit numbers in URL-safe base64: 11 chars, and since 11 × 6 = 66 bits the
 * last char carries 2 zero padding bits, which leaves only 16 possible values.
 */
// oxlint-disable-next-line eslint/require-unicode-regexp
const VIDEO_ID = /^[A-Za-z0-9_-]{10}[AEIMQUYcgkosw048]$/

const VIDEO_HOSTS = new Set([
	'youtube.com',
	'www.youtube.com',
	'm.youtube.com',
	'music.youtube.com',
	'youtube-nocookie.com',
	'www.youtube-nocookie.com',
])

const CHANNEL_HOSTS = new Set(VIDEO_HOSTS)

const YOUTUBE_HOSTS = new Set([...VIDEO_HOSTS, 'youtu.be'])

/** Path roots followed by the video id, e.g. `/shorts/<id>`. */
const ID_PATH_ROOTS = new Set(['shorts', 'embed', 'live', 'v', 'e'])

/**
 * One address and nothing else: no user info or port, no text or second link after it. A
 * parameter may hold a URL, as `origin=` of an embed does. `URL` alone is laxer, since it drops line
 * breaks and takes spaces and any other text into the query.
 */
const ONE_ADDRESS = /^(?:https?:\/\/)?[a-z.-]+\/(?:=https?:\/\/|(?!https?:\/\/)[^\s\\])*$/iu

export function isVideoId(value: string): boolean {
	return VIDEO_ID.test(value)
}

/**
 * Recognizes a search query that points at a single video: a YouTube video URL or a bare
 * video id. Returns null for anything else, including queries escaped with a leading `\`, text
 * around a URL and a URL with two different videos. What to do with the video is up to the caller.
 * Cheap checks run first so ordinary search text never reaches URL parsing.
 */
export function parseVideoQuery(query: string): VideoTarget | null {
	const text = query.trim()

	if (text.length < 11 || text.startsWith('\\')) {
		return null
	}

	if (text.length === 11) {
		return looksLikeBareId(text) ? { id: text } : null
	}

	if (!/youtu/iu.test(text) || !ONE_ADDRESS.test(text)) {
		return null
	}

	const url = parseAddress(text)

	if (!url) {
		return null
	}

	const id = linkedVideoId(url)

	if (id === null || !isVideoId(id)) {
		return null
	}

	const { searchParams } = url
	const t = parseTimestamp(onlyValue(searchParams, searchParams.has('t') ? 't' : 'start'))
	const list = onlyValue(searchParams, 'list')

	return {
		id,
		...(t !== undefined && { t }),
		...(list !== null && isListId(list) && hasYoutubeListPrefix(list) && { list }),
	}
}

/** What the URL has in the place of a video id, null when it isn't a video's. */
function linkedVideoId({ hostname, pathname, searchParams }: URL): string | null {
	const [root = '', id = null, ...rest] = pathname.replace(/\/$/u, '').split('/').slice(1)

	if (hostname === 'youtu.be') {
		return id === null ? root : null
	}

	if (!VIDEO_HOSTS.has(hostname) || rest.length > 0) {
		return null
	}

	if (root === 'watch') {
		return id === null ? onlyValue(searchParams, 'v') : null
	}

	// `/embed/videoseries?list=` embeds a playlist, and the word has the shape of an id.
	return ID_PATH_ROOTS.has(root) && id !== 'videoseries' ? id : null
}

/** The parameter's value, null when it is missing or given with different values. */
function onlyValue(params: URLSearchParams, name: string): string | null {
	const [value = null, ...others] = new Set(params.getAll(name))

	return others.length === 0 ? value : null
}

export function watchUrl({ id, t, list }: VideoTarget): string {
	const url = queueWatchUrl(id, list ?? null)

	return t === undefined ? url : `${url}&t=${t}`
}

/** Whether the text is an address on a YouTube host, with or without `https://`, whatever it points at. */
export function isYoutubeAddress(text: string): boolean {
	// Every YouTube host has it, and ordinary search text never reaches URL parsing.
	if (!/youtu/iu.test(text)) {
		return false
	}

	const url = parseAddress(text)

	return url !== null && YOUTUBE_HOSTS.has(url.hostname)
}

/** Recognizes a YouTube channel handle URL and returns the handle without `@`. */
export function parseChannelQuery(query: string): string | null {
	const text = query.trim()

	// oxlint-disable-next-line eslint/require-unicode-regexp
	if (!text || text.startsWith('\\') || !/youtu/i.test(text)) {
		return null
	}

	const url = parseAddress(text)

	if (!url || !CHANNEL_HOSTS.has(url.hostname.toLowerCase())) {
		return null
	}

	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	const match = /^\/@([\w.-]{3,30})\/?$/.exec(url.pathname)

	return match?.[1] ?? null
}

/** The address in `text`, with or without `https://`. Not `URL.parse`: Safari 17 doesn't have it. */
function parseAddress(text: string): URL | null {
	try {
		return new URL(/^https?:\/\//iu.test(text) ? text : `https://${text}`)
	} catch {
		return null
	}
}

/**
 * A valid id can still be an ordinary word ("programming" fits the pattern), so a bare id also
 * needs a digit, `-`, `_`, or an uppercase letter after the first char. Real ids fail that only
 * when they are all lowercase letters apart from the first, roughly 1 in 10 000.
 */
function looksLikeBareId(text: string): boolean {
	// oxlint-disable-next-line eslint/require-unicode-regexp
	return isVideoId(text) && /[0-9_-]|.[A-Z]/.test(text)
}

/** Accepts `90`, `90s`, `1m30s`, `1h2m3s`. */
function parseTimestamp(value: string | null): number | undefined {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!value) {
		return undefined
	}

	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(value)

	if (!match) {
		return undefined
	}

	const [, h = 0, m = 0, s = 0] = match
	const seconds = Number(h) * 3600 + Number(m) * 60 + Number(s)

	return seconds > 0 && Number.isSafeInteger(seconds) ? seconds : undefined
}
