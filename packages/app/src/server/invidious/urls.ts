import { userPictureUrl } from '../proxy-url'
import { auxUrl } from './media-urls'

/* Src/invidious/videos.cr build_thumbnails at UPSTREAM.sha (57cc097). */
const thumbnails: [string, string, number, number][] = [
	['maxres', 'maxres', 1280, 720],
	['maxresdefault', 'maxresdefault', 1280, 720],
	['sddefault', 'sddefault', 640, 480],
	['high', 'hqdefault', 480, 360],
	['medium', 'mqdefault', 320, 180],
	['default', 'default', 120, 90],
	['start', '1', 120, 90],
	['middle', '2', 120, 90],
	['end', '3', 120, 90],
]

/* Signed, so private-mode clients can load the images without credentials. */
export function videoThumbnails(
	origin: string,
	id: string,
	now?: number,
): { quality: string; url: string; width: number; height: number }[] {
	return thumbnails.map(([quality, name, width, height]) => ({
		quality,
		url: auxUrl(origin, `/vi/${id}/${name}.jpg`, now),
		width,
		height,
	}))
}

const AUTHOR_SIZES = [32, 48, 76, 100, 176, 512]

/** `sizes` picks which to sign: signing is most of the cost, so a caller after one asks for one. */
// oxlint-disable-next-line eslint/max-params -- `sizes` follows the optional clock every URL builder here ends with.
export function authorThumbnails(
	origin: string,
	image: string | null,
	now?: number,
	sizes: readonly number[] = AUTHOR_SIZES,
): { url: string; width: number; height: number }[] {
	if (image === null || image === '') {
		return []
	}

	/* Raw YouTube avatars go through the proxy path scheme first; our own paths are used as is. */
	const proxied = /^https?:/u.test(image) ? (userPictureUrl(image) ?? image) : image
	const source = new URL(proxied, origin)
	const path = source.pathname.replace(/^\/img\/usr/u, '').replace(/^\/ggpht/u, '')
	const clean = path.replace(/[=]s\d+[^/]*$/u, '')

	return sizes.map((size) => ({
		url: auxUrl(origin, `/ggpht${clean}=s${size}`, now),
		width: size,
		height: size,
	}))
}

export function playlistThumbnail(
	origin: string,
	image: string | null,
	now?: number,
): string | null {
	if (image === null) {
		return null
	}

	const url = new URL(image, origin)
	const path = url.pathname.replace(/^\/img\/(?<id>[^/]+)\//u, '/vi/$<id>/')

	return auxUrl(origin, path + url.search, now)
}
