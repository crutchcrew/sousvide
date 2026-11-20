import type { NativeComment } from '../shared/comments'

export type Segment =
	| { kind: 'text'; text: string }
	| { kind: 'seek'; text: string; seconds: number }
	| { kind: 'link'; text: string; href: string; external: boolean }

/* `90`, `90s`, `1m30s`, `1h2m3s`: the forms YouTube puts in `t`. */
const TIME_OFFSET = /^(?:(?<hours>\d+)h)?(?:(?<minutes>\d+)m)?(?:(?<seconds>\d+)s?)?$/u

function parseTimeOffset(value: string): number | null {
	const groups = TIME_OFFSET.exec(value)?.groups

	if (!groups || value === '') {
		return null
	}

	const { hours = '0', minutes = '0', seconds = '0' } = groups

	return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
}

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
