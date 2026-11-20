import type { APIRoute } from 'astro'

import { getAvatarImage } from '../../../server/avatar'
import { HttpError, route } from '../../../server/http'
import { isPublicMode } from '../../../server/policy'

const USER_ID = /^[a-z0-9]{16}$/u

const ETAG = /^[0-9a-f]{16}$/u

/**
 * Whether `If-None-Match` matches `etag` (RFC 9110 §13.1.2: `*`, a list, weak comparison). Our
 * etags are hex, so splitting on commas can't break a tag that could match.
 */
function noneMatch(header: string | null, etag: string): boolean {
	return (
		header?.split(',').some((tag) => {
			const value = tag.trim()

			return value === '*' || value.replace(/^W\//u, '') === `"${etag}"`
		}) === true
	)
}

/**
 * Serves a stored avatar, `?s=64` for the small size. The etag is part of the path, so the
 * response is immutable: a changed avatar gets a new URL. In private mode the middleware turns
 * anonymous requests away before this runs, so the browser must revalidate every use
 * (`no-cache` + 304) instead of reusing a cached copy after sign-out.
 */
export const GET: APIRoute = route.public(({ params, url, request }) => {
	const { userId = '', etag = '' } = params
	const size = url.searchParams.get('s')

	if (
		!USER_ID.test(userId) ||
		!ETAG.test(etag) ||
		(size !== null && size !== '64' && size !== '256')
	) {
		throw new HttpError(400, 'INVALID_AVATAR_PATH', 'Invalid avatar path')
	}

	const image = getAvatarImage(userId, etag, size === '64' ? 'small' : 'large')

	if (image === null) {
		throw new HttpError(404, 'NOT_FOUND', 'No such avatar')
	}

	const cacheControl = isPublicMode() ? 'public, max-age=31536000, immutable' : 'private, no-cache'

	if (noneMatch(request.headers.get('If-None-Match'), etag)) {
		return new Response(null, {
			status: 304,
			headers: { 'Cache-Control': cacheControl, ETag: `"${etag}"` },
		})
	}

	return new Response(image, {
		headers: {
			'Content-Type': 'image/webp',
			'Content-Length': String(image.byteLength),
			'Cache-Control': cacheControl,
			ETag: `"${etag}"`,
		},
	})
})
