import { youtubeFetch } from './youtube-proxy'

const RASTER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'])

/**
 * Fetches an image from Google on the server and streams it back. Nothing from the client
 * request (cookies, user agent, IP, referer) is forwarded.
 */
export async function proxyImage(upstream: URL): Promise<Response> {
	let response: Response

	try {
		response = await youtubeFetch(upstream, {
			credentials: 'omit',
			referrerPolicy: 'no-referrer',
			redirect: 'error',
			signal: AbortSignal.timeout(10_000),
		})
	} catch {
		return new Response(null, { status: 502 })
	}

	const contentType = response.headers.get('content-type') ?? ''
	const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? ''

	if (!response.ok) {
		await response.body?.cancel()

		return new Response(null, { status: response.status === 404 ? 404 : 502 })
	}

	// SVG and HTML can run script when opened directly, so only raster formats pass.
	if (!RASTER_TYPES.has(mediaType)) {
		await response.body?.cancel()

		return new Response(null, { status: 502 })
	}

	const headers = new Headers({
		'content-type': contentType,
		'cache-control': 'public, max-age=86400, immutable',
		'x-content-type-options': 'nosniff',
		'content-security-policy': "default-src 'none'; sandbox",
	})

	const length = response.headers.get('content-length')

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (length) {
		headers.set('content-length', length)
	}

	return new Response(response.body, { status: 200, headers })
}

const YOUTUBE_IMAGE_HOSTNAME = 'i.ytimg.com'

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function getThumbnailUrl({ id, filename }: { id: string; filename: string }) {
	const folder = filename.endsWith('.webp') ? 'vi_webp' : 'vi'

	return new URL(`https://${YOUTUBE_IMAGE_HOSTNAME}/${folder}/${id}/${filename}`)
}
