import { parseTimeOffset } from '#/lib/linkify'

import type { NativeComment } from '../shared/comments'

export type Segment =
	| { kind: 'text'; text: string }
	| { kind: 'seek'; text: string; seconds: number }
	| { kind: 'link'; text: string; href: string; external: boolean }

/** A link into the video being watched, such as `/watch?v=<id>&t=90`, is a seek, not a navigation. */
function sameVideoSeconds(path: string, videoId: string): number | null {
	const url = new URL(path, 'http://instance.invalid')

	if (url.pathname !== '/watch' || url.searchParams.get('v') !== videoId) {
		return null
	}

	const offset = url.searchParams.get('t')

	return offset === null ? null : parseTimeOffset(offset)
}

// Browsers read `/\host` as `//host` too, so both leave the instance.
function isInstancePath(url: string): boolean {
	return url.startsWith('/') && url[1] !== '/' && url[1] !== '\\'
}

function hasPlaylist(path: string): boolean {
	return new URL(path, 'http://instance.invalid').searchParams.has('list')
}

function isExternalUrl(url: string): boolean {
	if (!URL.canParse(url)) {
		return false
	}

	const { protocol } = new URL(url)

	return protocol === 'http:' || protocol === 'https:'
}

/**
 * Splits a comment body into what to render. Run URLs come from the API but reach an `href`, so
 * only an instance path or an absolute http(s) URL becomes a link: `javascript:` URLs and
 * `//host` or `/\host` (paths that would leave the instance) stay plain text.
 */
export function commentSegments(
	comment: Pick<NativeComment, 'text' | 'runs'>,
	videoId: string,
): Segment[] {
	if (comment.runs.length === 0) {
		return [{ kind: 'text', text: comment.text }]
	}

	return comment.runs.map(({ text, url, startSeconds }): Segment => {
		// A seek stays on this page, so it would lose the playlist the link opens.
		if (url !== undefined && isInstancePath(url) && hasPlaylist(url)) {
			return { kind: 'link', text, href: url, external: false }
		}

		if (startSeconds !== undefined && Number.isFinite(startSeconds) && startSeconds >= 0) {
			return { kind: 'seek', text, seconds: startSeconds }
		}

		if (url === undefined) {
			return { kind: 'text', text }
		}

		if (isInstancePath(url)) {
			const seconds = sameVideoSeconds(url, videoId)

			return seconds === null
				? { kind: 'link', text, href: url, external: false }
				: { kind: 'seek', text, seconds }
		}

		return isExternalUrl(url)
			? { kind: 'link', text, href: url, external: true }
			: { kind: 'text', text }
	})
}
