/**
 * Pure (no DOM) linkifier. Converts a plain-text YouTube video description into safe HTML:
 * - All text is HTML-escaped (no XSS: `<`, `>`, `"`, `&`, `` ` `` are escaped)
 * - URLs (http/https) are linkified
 * - YouTube URLs (youtube.com/watch, youtu.be, /shorts/, /live/, /channel/, /@handle,
 *   /playlist) are rewritten to sousvide-internal routes
 * - All other links get rel="noreferrer noopener nofollow" (target="_blank" optional)
 */

import { isListId } from './queue'

/** Escapes `<`, `>`, `"`, `&`, and backtick to prevent XSS. */
export function escapeHtml(text: string): string {
	return text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;')
		.replaceAll('`', '&#96;')
}

const YT_VIDEO_HOSTS = new Set([
	'youtube.com',
	'www.youtube.com',
	'm.youtube.com',
	'music.youtube.com',
	'youtu.be',
	'youtube-nocookie.com',
	'www.youtube-nocookie.com',
])

/** Whether the URL points at a YouTube host. */
export function isYoutubeHost(url: URL): boolean {
	return YT_VIDEO_HOSTS.has(url.hostname.toLowerCase())
}

/**
 * Strips YouTube's `/redirect?q=<target>` wrapper, which carries a viewer-bound `redir_token`.
 * Returns the decoded http(s) target, or the input unchanged when it is not such a wrapper.
 */
export function unwrapYoutubeRedirect(rawUrl: string): string {
	let url: URL

	try {
		url = new URL(rawUrl)
	} catch {
		return rawUrl
	}

	if (!isYoutubeHost(url) || url.pathname !== '/redirect') {
		return rawUrl
	}

	const target = url.searchParams.get('q')

	if (target !== null && /^https?:\/\//iu.test(target) && URL.canParse(target)) {
		return target
	}

	return rawUrl
}

/*
 * Channel pages: /channel/<id> stays on the instance's /channel page, which redirects to the handle
 * page or, for a channel without a handle, shows the channel itself. /@<id> would be read as a handle and 404s there. /@<handle> stays, and the instance has its
 * own pages for /c/<name> and /user/<name>.
 */
function rewriteChannelPath(pathParts: string[]): string | null {
	const [first, second] = pathParts

	if (pathParts.length === 0) {
		return null
	}

	if (first.startsWith('@')) {
		return `/${first}`
	}

	if (pathParts.length < 2) {
		return null
	}

	if (first === 'channel') {
		return `/channel/${second}`
	}

	return first === 'c' || first === 'user' ? `/${first}/${second}` : null
}

/* `90`, `90s`, `1m30s`, `1h2m3s`: the forms YouTube puts in `t`. */
const TIME_OFFSET = /^(?:(?<hours>\d+)h)?(?:(?<minutes>\d+)m)?(?:(?<seconds>\d+)s?)?$/u

/** The seconds a YouTube `t` stands for, null for anything else. */
export function parseTimeOffset(value: string): number | null {
	const groups = TIME_OFFSET.exec(value)?.groups

	if (!groups || value === '') {
		return null
	}

	const { hours = '0', minutes = '0', seconds = '0' } = groups

	return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
}

/** A video link's parameters, with the id as `v` as written: /watch explains a malformed one. */
function videoParams(url: URL, [first = '', second = '']: string[]): URLSearchParams | null {
	if (url.hostname === 'youtu.be') {
		/* YouTube also takes `youtu.be/<id>&t=90`, so the path is read as part of the query. */
		return new URLSearchParams(`v=${first}&${url.search.slice(1)}`)
	}

	if (first === 'shorts' || first === 'live') {
		return new URLSearchParams(`v=${second}&${url.search.slice(1)}`)
	}

	return first === 'watch' ? url.searchParams : null
}

/** The /watch route for a video link, with its playlist and its start time in the seconds /watch takes. */
function rewriteVideoUrl(url: URL, pathParts: string[]): string | null {
	const written = videoParams(url, pathParts)
	const id = written?.get('v')

	// oxlint-disable-next-line typescript/strict-boolean-expressions -- An empty id is no id
	if (!written || !id) {
		return null
	}

	const params = new URLSearchParams({ v: id })
	const list = written.get('list')

	if (list !== null && isListId(list)) {
		params.set('list', list)
	}

	const time = written.get('t')

	// oxlint-disable-next-line typescript/strict-boolean-expressions -- An empty time is no time, not 0
	if (time) {
		/* /watch also takes other numbers: a negative one is behind a live edge. */
		const t = parseTimeOffset(time) ?? Number(time)

		if (Number.isFinite(t)) {
			params.set('t', `${t}`)
		}
	}

	return `/watch?${params}`
}

/**
 * Rewrites a YouTube URL to a sousvide internal route.
 * Returns null if the URL is not a recognized YouTube URL to rewrite.
 * Returns the internal route string if it was rewritten.
 */
export function rewriteYoutubeUrl(rawUrl: string): string | null {
	let url: URL

	try {
		url = new URL(rawUrl)
	} catch {
		return null
	}

	// Only rewrite http/https
	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		return null
	}

	if (!isYoutubeHost(url)) {
		return null
	}

	const pathParts = url.pathname.split('/').filter(Boolean)

	const watchPath = rewriteVideoUrl(url, pathParts)

	if (watchPath !== null) {
		return watchPath
	}

	const channelPath = rewriteChannelPath(pathParts)

	if (channelPath !== null) {
		return channelPath
	}

	// `youtube.com/playlist?list=<id>`
	if (pathParts[0] === 'playlist') {
		const list = url.searchParams.get('list')

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (list) {
			return `/playlist?list=${list}`
		}

		return null
	}

	return null
}

// Match http/https URLs (greedy, stops at whitespace or certain punctuation)
// oxlint-disable-next-line eslint/require-unicode-regexp
export const URL_RE = /https?:\/\/[^\s<>"'`​]+[^\s<>"'`​.,;:!?)]/g

/**
 * Converts a plain-text description to safe HTML with URLs linkified and
 * YouTube URLs rewritten to sousvide routes.
 *
 * Returns an HTML string. Safe to set as innerHTML when used with a trusted caller.
 */
export function linkify(text: string): string {
	const parts: string[] = []
	let lastIndex = 0

	for (const match of text.matchAll(URL_RE)) {
		// oxlint-disable-next-line eslint/prefer-destructuring
		const url = match[0]
		const start = match.index

		// Escape literal text before the URL
		if (start > lastIndex) {
			parts.push(escapeHtml(text.slice(lastIndex, start)))
		}

		const internalRoute = rewriteYoutubeUrl(url)

		// oxlint-disable-next-line typescript/strict-boolean-expressions
		if (internalRoute) {
			// Internal link: no rel, no target
			parts.push(`<a href="${escapeHtml(internalRoute)}">${escapeHtml(url)}</a>`)
		} else {
			// External link: safe rel
			parts.push(
				`<a href="${escapeHtml(url)}" rel="noreferrer noopener nofollow" target="_blank">${escapeHtml(url)}</a>`,
			)
		}

		lastIndex = start + url.length
	}

	// Remainder
	if (lastIndex < text.length) {
		parts.push(escapeHtml(text.slice(lastIndex)))
	}

	return parts.join('')
}
