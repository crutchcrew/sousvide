/**
 * Rewrites Google image hosts to our own proxy routes so the browser never talks to Google.
 */

import { isThumbnailFile, isVideoId } from './youtube'

/**
 * Maps a video id and thumbnail file name to `/img/<id>/<file>` (proxied from i.ytimg.com).
 */
export function thumbnailUrl(videoId: string, file = 'mqdefault.jpg'): string {
	return `/img/${videoId}/${file}`
}

const USER_PICTURES_HOSTS = new Set(['yt3.ggpht.com', 'yt3.googleusercontent.com'])

/** Matches the trailing `=...` parameter block of a yt3 image path. */
// oxlint-disable-next-line eslint/require-unicode-regexp
const PARAMS_SUFFIX = /[=][^/]*$/

/** Banners are width-based (`=w1060-fcrop64=1,...`); avatars are square (`=s88-c-k-...`). */
// oxlint-disable-next-line eslint/require-unicode-regexp
const BANNER_PARAMS = /^=w\d+/

/**
 * Maps a yt3 avatar or banner URL to `/img/usr/<path>` (proxied from yt3.ggpht.com), replacing the
 * parameter suffix with a proxy-safe one: `=s<size>` square crop for avatars, plain `=w<size>` for
 * banners (their crop params contain characters the proxy path can't hold). Unknown hosts return null.
 */
export function userPictureUrl(url: string | null | undefined, size = 88): string | null {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!url) {
		return null
	}

	try {
		const parsed = new URL(url, 'https://yt3.ggpht.com')

		if (!USER_PICTURES_HOSTS.has(parsed.hostname)) {
			return null
		}

		const params = PARAMS_SUFFIX.exec(parsed.pathname)?.[0] ?? ''
		const suffix = BANNER_PARAMS.test(params) ? `=w${size}` : `=s${size}-c-k-c0x00ffffff-no-rj`
		const path = params ? parsed.pathname.slice(0, -params.length) : parsed.pathname

		return `/img/usr${path}${suffix}`
	} catch {
		return null
	}
}

const YTIMG_HOST = 'i.ytimg.com'

/** Matches `/vi/<id>/<file>` or `/vi_webp/<id>/<file>` paths from i.ytimg.com. */
// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
const YTIMG_PATH = /^\/vi(?:_webp)?\/([^/]+)\/([^/?#]+)$/

/**
 * Rewrites a raw i.ytimg.com thumbnail URL to the app's `/img/<id>/<file>` proxy route.
 * Returns null when the URL is not a recognisable i.ytimg.com video thumbnail.
 */
export function ytimgThumbnailUrl(url: string | null | undefined): string | null {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!url) {
		return null
	}

	try {
		const parsed = new URL(url)

		if (parsed.hostname !== YTIMG_HOST) {
			return null
		}

		const m = YTIMG_PATH.exec(parsed.pathname)

		if (!m) {
			return null
		}

		const [, id, file] = m

		if (!isVideoId(id) || !isThumbnailFile(file)) {
			return null
		}

		return `/img/${id}/${file}`
	} catch {
		return null
	}
}
