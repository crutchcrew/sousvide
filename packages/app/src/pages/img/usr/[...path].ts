import type { APIRoute } from 'astro'

import { proxyImage } from '../../../server/image'

const YOUTUBE_AVATAR_DOMAIN = 'https://yt3.ggpht.com'

// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
const PATH_REGEX = /^[\w\-=.]+(\/[\w\-=.]+)*$/

// oxlint-disable-next-line eslint/require-unicode-regexp
const PATH_SEGMENT_REGEX = /^\.+$/

/**
 * Channel avatar proxy for yt3.ggpht.com.
 */
// oxlint-disable-next-line eslint/func-style, typescript/promise-function-async
export const GET: APIRoute = ({ params }) => {
	const { path } = params

	if (
		path === undefined ||
		path.length === 0 ||
		!PATH_REGEX.test(path) ||
		path.split('/').some((segment) => PATH_SEGMENT_REGEX.test(segment))
	) {
		return Response.json({ errorMessage: 'invalid image path' }, { status: 400 })
	}

	const upstream = new URL(YOUTUBE_AVATAR_DOMAIN)
	upstream.pathname = path

	return proxyImage(upstream)
}
